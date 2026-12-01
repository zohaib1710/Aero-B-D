SET search_path = app, pg_catalog;

-- The source policy sheet is dated 31 August 2026. These rows become active
-- when this migration is applied and apply only when a new sale is created.
CREATE TABLE tenant_discount_policy_types (
  type_id integer PRIMARY KEY REFERENCES customer_types(id) ON DELETE RESTRICT,
  source_document_date date NOT NULL,
  activated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenant_floor_discounts (
  id serial PRIMARY KEY,
  type_id integer NOT NULL REFERENCES tenant_discount_policy_types(type_id) ON DELETE RESTRICT,
  floor_id integer NOT NULL REFERENCES floors(id) ON DELETE RESTRICT,
  discount_pct numeric(5,2) NOT NULL CHECK (discount_pct BETWEEN 0 AND 100),
  UNIQUE (type_id, floor_id)
);

ALTER TABLE sales
  ADD COLUMN discount_policy_id integer REFERENCES tenant_floor_discounts(id) ON DELETE RESTRICT;

-- Add 1st Floor without changing existing floor names or shop inventory.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM floors)
     AND NOT EXISTS (SELECT 1 FROM floors WHERE lower(btrim(name)) = '1st floor') THEN
    UPDATE floors SET sort_order = sort_order + 1 WHERE sort_order > 3;
    INSERT INTO floors(code, name, sort_order) VALUES ('1', '1st Floor', 4);
  END IF;

END $$;

-- The migration may run before the legacy inventory is imported into a new
-- Supabase project. This bootstrap links the existing Tanant type and floors
-- when they become available; sale processing uses only the resulting IDs.
CREATE FUNCTION fn_install_tenant_discount_policy() RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_type integer;
BEGIN
  IF (SELECT count(*) FROM customer_types WHERE lower(btrim(name)) = 'tanant') = 0 THEN
    RETURN;
  END IF;
  IF (SELECT count(*) FROM customer_types WHERE lower(btrim(name)) = 'tanant') <> 1 THEN
    RAISE EXCEPTION 'Expected at most one Tanant customer type';
  END IF;
  IF EXISTS (SELECT 1 FROM floors)
     AND NOT EXISTS (SELECT 1 FROM floors WHERE lower(btrim(name)) = '1st floor') THEN
    UPDATE floors SET sort_order = sort_order + 1 WHERE sort_order > 3;
    INSERT INTO floors(code, name, sort_order) VALUES ('1', '1st Floor', 4);
  END IF;
  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('Basement'), ('Lower Ground'), ('Ground'), ('Upper Ground'), ('1st Floor')
    ) required(name)
    WHERE NOT EXISTS (SELECT 1 FROM floors f WHERE lower(btrim(f.name)) = lower(required.name))
  ) THEN
    RETURN;
  END IF;

  SELECT id INTO v_type FROM customer_types WHERE lower(btrim(name)) = 'tanant';
  INSERT INTO tenant_discount_policy_types(type_id, source_document_date)
  VALUES (v_type, DATE '2026-08-31') ON CONFLICT (type_id) DO NOTHING;
  INSERT INTO tenant_floor_discounts(type_id, floor_id, discount_pct)
  SELECT v_type, f.id, p.discount_pct
    FROM (VALUES
      ('Basement', 30.00::numeric),
      ('Lower Ground', 25.00::numeric),
      ('Ground', 10.00::numeric),
      ('Upper Ground', 15.00::numeric),
      ('1st Floor', 20.00::numeric)
    ) p(floor_name, discount_pct)
    JOIN floors f ON lower(btrim(f.name)) = lower(p.floor_name)
  ON CONFLICT (type_id, floor_id) DO NOTHING;
END $$;
ALTER FUNCTION fn_install_tenant_discount_policy() SET search_path = app, pg_catalog;

CREATE FUNCTION trg_install_tenant_policy_from_floor() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_install_tenant_discount_policy();
  RETURN NEW;
END $$;
ALTER FUNCTION trg_install_tenant_policy_from_floor() SET search_path = app, pg_catalog;
CREATE FUNCTION trg_install_tenant_policy_from_type() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_install_tenant_discount_policy();
  RETURN NEW;
END $$;
ALTER FUNCTION trg_install_tenant_policy_from_type() SET search_path = app, pg_catalog;
CREATE TRIGGER install_tenant_policy_after_floor
  AFTER INSERT OR UPDATE OF name ON floors
  FOR EACH ROW EXECUTE FUNCTION trg_install_tenant_policy_from_floor();
CREATE TRIGGER install_tenant_policy_after_type
  AFTER INSERT OR UPDATE OF name ON customer_types
  FOR EACH ROW EXECUTE FUNCTION trg_install_tenant_policy_from_type();

SELECT fn_install_tenant_discount_policy();

-- Keep the existing pricing and schedule rules; only snapshot the applied
-- tenant policy row on new sales and validate it inside the sale transaction.
DROP FUNCTION fn_create_sale(int, int, int, numeric, boolean, numeric, int, date, int, numeric, date);

CREATE FUNCTION fn_create_sale(
  p_customer int, p_shop int, p_officer int, p_discount numeric, p_discount_approved boolean,
  p_booking numeric, p_n int, p_first_due date, p_freq int DEFAULT 1,
  p_poss numeric DEFAULT 0, p_poss_date date DEFAULT NULL, p_discount_policy_id integer DEFAULT NULL
) RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
  v_floor int;
  v_type int;
  v_tenant boolean := false;
  v_list numeric;
  v_net numeric;
  v_min numeric;
  v_policy_discount numeric;
  v_policy_id integer;
  v_id int;
  v_sum numeric;
BEGIN
  SELECT status, floor_id INTO v_status, v_floor FROM shops WHERE id = p_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shop % not found before sale pricing', p_shop; END IF;
  IF v_status <> 'available' THEN RAISE EXCEPTION 'Shop is not available (status: %)', v_status; END IF;

  SELECT type_id INTO v_type FROM customers WHERE id = p_customer;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer % not found', p_customer; END IF;

  SELECT EXISTS (SELECT 1 FROM tenant_discount_policy_types WHERE type_id = v_type)
    INTO v_tenant;
  IF v_tenant THEN
    SELECT id, discount_pct INTO v_policy_id, v_policy_discount
      FROM tenant_floor_discounts WHERE type_id = v_type AND floor_id = v_floor;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Tenant sales are not allowed on this floor';
    END IF;
    IF p_discount_policy_id IS DISTINCT FROM v_policy_id OR p_discount IS DISTINCT FROM v_policy_discount THEN
      RAISE EXCEPTION 'Tenant discount must match the configured floor policy';
    END IF;
  ELSIF p_discount_policy_id IS NOT NULL THEN
    RAISE EXCEPTION 'A tenant discount policy cannot be used for this customer';
  END IF;

  IF NOT v_tenant AND p_discount > fn_setting('max_discount_pct_no_approval')
     AND NOT COALESCE(p_discount_approved, false) THEN
    RAISE EXCEPTION 'Discount above % percent needs manager approval', fn_setting('max_discount_pct_no_approval');
  END IF;
  SELECT list_price, net_price, min_booking INTO v_list, v_net, v_min FROM fn_price(p_shop, p_discount);
  IF p_booking < v_min THEN
    RAISE EXCEPTION 'Booking amount must be at least % percent of the net price (PKR %)', fn_setting('min_booking_pct'), v_min;
  END IF;

  INSERT INTO sales(customer_id, shop_id, officer_id, list_price, discount_pct, net_price, discount_policy_id)
  VALUES (p_customer, p_shop, p_officer, v_list, p_discount, v_net, v_policy_id) RETURNING id INTO v_id;
  INSERT INTO installments(sale_id, seq, kind, due_date, amount)
    SELECT v_id, s.seq, s.kind, s.due_date, s.amount
      FROM fn_build_schedule(v_net, p_booking, p_n, p_first_due, p_freq, p_poss, p_poss_date) s;

  SELECT sum(amount) INTO v_sum FROM installments WHERE sale_id = v_id;
  IF v_sum <> v_net THEN RAISE EXCEPTION 'Schedule total % does not match net price %', v_sum, v_net; END IF;
  UPDATE shops SET status = 'booked' WHERE id = p_shop;
  RETURN v_id;
END $$;
ALTER FUNCTION fn_create_sale(int,int,int,numeric,boolean,numeric,int,date,int,numeric,date,integer)
  SET search_path = app, pg_catalog;

CREATE OR REPLACE VIEW v_sale_status AS
SELECT s.id AS sale_id, c.id AS customer_id, c.name AS customer, c.phone, c.whatsapp, c.opt_out,
       t.id AS type_id, t.name AS customer_type,
       sh.id AS shop_id, sh.shop_no, fl.id AS floor_id, fl.name AS floor, fl.sort_order AS floor_order,
       s.net_price, s.discount_pct, s.officer_id, o.name AS officer, s.sold_on, s.completed_on,
       a.received, a.balance, a.overdue_amount, a.pending_amount, a.max_days_late, a.next_due, a.fee_due,
       fn_sale_grace(s.id) AS grace_days,
       CASE WHEN a.balance = 0 THEN 'complete'
            WHEN a.overdue_amount > 0 THEN 'overdue'
            ELSE 'pending' END AS status,
       s.list_price, s.list_price - s.net_price AS discount_amount, s.discount_policy_id
  FROM sales s
  JOIN customers c ON c.id = s.customer_id
  JOIN customer_types t ON t.id = c.type_id
  JOIN shops sh ON sh.id = s.shop_id
  JOIN floors fl ON fl.id = sh.floor_id
  JOIN users o ON o.id = s.officer_id
  JOIN LATERAL (
    SELECT sum(v.paid_amount) AS received,
           sum(v.unpaid) AS balance,
           sum(CASE WHEN v.status = 'overdue' THEN v.unpaid ELSE 0 END) AS overdue_amount,
           sum(CASE WHEN v.status = 'pending' THEN v.unpaid ELSE 0 END) AS pending_amount,
           max(v.days_late) AS max_days_late,
           min(v.due_date) FILTER (WHERE v.unpaid > 0) AS next_due,
           sum(v.fee_due) AS fee_due
      FROM v_installment_status v WHERE v.sale_id = s.id
  ) a ON true
 WHERE s.status IN ('active', 'completed');

COMMENT ON TABLE tenant_discount_policy_types IS
  'Customer types eligible for the approved tenant floor discount schedule; source sheet dated 2026-08-31.';

REVOKE ALL ON FUNCTION fn_create_sale(int,int,int,numeric,boolean,numeric,int,date,int,numeric,date,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION fn_install_tenant_discount_policy() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aero_runtime') THEN
    GRANT SELECT ON tenant_discount_policy_types, tenant_floor_discounts TO aero_runtime;
    GRANT EXECUTE ON FUNCTION fn_create_sale(int,int,int,numeric,boolean,numeric,int,date,int,numeric,date,integer) TO aero_runtime;
  END IF;
END $$;
