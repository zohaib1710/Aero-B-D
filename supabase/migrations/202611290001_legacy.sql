-- Financial baseline copied without calculation changes from db/01_schema.sql and db/02_procedures.sql.
CREATE SCHEMA IF NOT EXISTS app;
SET search_path = app, pg_catalog;
-- ============================================================
-- Shop Sales Recovery Module (PostgreSQL 12+)
-- 01_schema.sql : tables, constraints, indexes, audit trigger
-- Floors run from Basement to 5th floor. At most 3 customer types.
-- Recovery status: pending, overdue, complete.
-- ============================================================


CREATE TABLE settings (
  key   text PRIMARY KEY,
  value text NOT NULL,
  note  text
);

CREATE TABLE users (
  id            serial PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin','manager','accounts','officer')),
  phone         text,
  active        boolean NOT NULL DEFAULT true
);

-- Floor categories: Basement, Ground, 1st ... 5th (edit in the setup screen)
CREATE TABLE floors (
  id         serial PRIMARY KEY,
  code       text NOT NULL UNIQUE,
  name       text NOT NULL,
  sort_order int  NOT NULL
);

-- Customer types: a maximum of three. Each may override the grace days and late fee rate.
CREATE TABLE customer_types (
  id                 serial PRIMARY KEY,
  name               text NOT NULL UNIQUE,
  description        text,
  grace_days         int CHECK (grace_days >= 0),            -- NULL = use the default setting
  late_fee_pct_month numeric(5,2) CHECK (late_fee_pct_month >= 0)  -- NULL = use the default setting
);

CREATE OR REPLACE FUNCTION fn_limit_customer_types() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM customer_types) >= 3 THEN
    RAISE EXCEPTION 'A maximum of 3 customer types is allowed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_limit_customer_types BEFORE INSERT ON customer_types FOR EACH ROW EXECUTE FUNCTION fn_limit_customer_types();

CREATE TABLE shops (
  id            serial PRIMARY KEY,
  shop_no       text NOT NULL UNIQUE,
  floor_id      int  NOT NULL REFERENCES floors(id),
  area_sqft     numeric(10,2) NOT NULL CHECK (area_sqft > 0),
  rate_per_sqft numeric(12,2) NOT NULL CHECK (rate_per_sqft >= 0),
  status        text NOT NULL DEFAULT 'available' CHECK (status IN ('available','booked','sold'))
);

CREATE TABLE customers (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  cnic       text UNIQUE,
  phone      text,
  whatsapp   text,
  address    text,
  type_id    int NOT NULL REFERENCES customer_types(id),
  opt_out    boolean NOT NULL DEFAULT false,      -- customer asked to stop messages
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sales (
  id            serial PRIMARY KEY,
  customer_id   int NOT NULL REFERENCES customers(id),
  shop_id       int NOT NULL REFERENCES shops(id),
  officer_id    int NOT NULL REFERENCES users(id),     -- sales person who recovers the money
  list_price    numeric(14,2) NOT NULL,
  discount_pct  numeric(5,2)  NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  net_price     numeric(14,2) NOT NULL CHECK (net_price > 0),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled','completed')),
  sold_on       date NOT NULL DEFAULT current_date,
  completed_on  date,
  cancel_reason text
);
CREATE UNIQUE INDEX one_active_sale_per_shop ON sales(shop_id) WHERE status = 'active';
CREATE INDEX ix_sales_customer ON sales(customer_id);
CREATE INDEX ix_sales_officer  ON sales(officer_id);

CREATE TABLE installments (
  id          serial PRIMARY KEY,
  sale_id     int NOT NULL REFERENCES sales(id),
  seq         int NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('booking','installment','possession')),
  due_date    date NOT NULL,
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0 AND paid_amount <= amount),
  UNIQUE (sale_id, seq)
);
CREATE INDEX ix_installments_unpaid ON installments(due_date) WHERE paid_amount < amount;

CREATE TABLE late_fees (
  id              serial PRIMARY KEY,
  installment_id  int NOT NULL UNIQUE REFERENCES installments(id),
  accrued         numeric(14,2) NOT NULL DEFAULT 0,
  paid            numeric(14,2) NOT NULL DEFAULT 0,
  waived          numeric(14,2) NOT NULL DEFAULT 0,
  accrued_through date,
  waive_reason    text,
  CHECK (paid >= 0 AND waived >= 0 AND paid + waived <= accrued)
);

CREATE TABLE receipts (
  id              serial PRIMARY KEY,
  sale_id         int NOT NULL REFERENCES sales(id),
  amount          numeric(14,2) NOT NULL CHECK (amount > 0),
  mode            text NOT NULL CHECK (mode IN ('cash','cheque','bank')),
  cheque_no       text,
  cheque_status   text NOT NULL DEFAULT 'na' CHECK (cheque_status IN ('na','received','cleared','bounced')),
  received_on     date NOT NULL DEFAULT current_date,
  unallocated     numeric(14,2) NOT NULL DEFAULT 0,
  is_reversed     boolean NOT NULL DEFAULT false,
  reversal_reason text,
  created_by      int REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_receipts_sale ON receipts(sale_id);

CREATE TABLE receipt_allocations (
  id             serial PRIMARY KEY,
  receipt_id     int NOT NULL REFERENCES receipts(id),
  installment_id int REFERENCES installments(id),
  fee_id         int REFERENCES late_fees(id),
  amount         numeric(14,2) NOT NULL CHECK (amount > 0),
  CHECK ((installment_id IS NULL) <> (fee_id IS NULL))
);

CREATE TABLE followups (
  id             serial PRIMARY KEY,
  sale_id        int NOT NULL REFERENCES sales(id),
  officer_id     int NOT NULL REFERENCES users(id),
  channel        text NOT NULL CHECK (channel IN ('call','visit','sms','whatsapp','note')),
  note           text,
  outcome        text NOT NULL,
  promise_date   date,
  promise_amount numeric(14,2),
  promise_status text NOT NULL DEFAULT 'none' CHECK (promise_status IN ('none','open','kept','broken')),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_followups_sale ON followups(sale_id);

CREATE TABLE reminders (
  id             serial PRIMARY KEY,
  sale_id        int NOT NULL REFERENCES sales(id),
  installment_id int NOT NULL REFERENCES installments(id),
  channel        text NOT NULL CHECK (channel IN ('sms','whatsapp')),
  reminder_date  date NOT NULL,
  message        text NOT NULL,
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  sent_at        timestamptz,
  error          text,
  UNIQUE (installment_id, channel, reminder_date)
);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  table_name text NOT NULL,
  row_id     text,
  action     text NOT NULL,
  old_data   jsonb,
  new_data   jsonb,
  changed_by text NOT NULL DEFAULT current_user,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION fn_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO audit_log(table_name, row_id, action, old_data, new_data)
  VALUES (TG_TABLE_NAME, COALESCE(to_jsonb(NEW)->>'id', to_jsonb(OLD)->>'id'), TG_OP,
          CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) END,
          CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW) END);
  RETURN NULL;
END $$;

CREATE TRIGGER trg_audit_sales     AFTER INSERT OR UPDATE OR DELETE ON sales     FOR EACH ROW EXECUTE FUNCTION fn_audit();
CREATE TRIGGER trg_audit_receipts  AFTER INSERT OR UPDATE OR DELETE ON receipts  FOR EACH ROW EXECUTE FUNCTION fn_audit();
CREATE TRIGGER trg_audit_late_fees AFTER INSERT OR UPDATE OR DELETE ON late_fees FOR EACH ROW EXECUTE FUNCTION fn_audit();

-- ============================================================
-- 02_procedures.sql : business rules, status views and alerts
--
-- RECOVERY STATUS (per installment and per sale)
--   complete : everything is paid
--   overdue  : something unpaid whose due date has passed
--   pending  : something unpaid, but nothing is past its due date yet
-- ============================================================

CREATE OR REPLACE FUNCTION fn_setting(p_key text) RETURNS numeric
LANGUAGE sql STABLE AS $$ SELECT value::numeric FROM settings WHERE key = p_key $$;

-- Grace days and late fee rate: customer type overrides the default setting
CREATE OR REPLACE FUNCTION fn_sale_grace(p_sale int) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT COALESCE(t.grace_days, fn_setting('grace_days')::int)
    FROM sales s JOIN customers c ON c.id = s.customer_id JOIN customer_types t ON t.id = c.type_id WHERE s.id = p_sale;
$$;

CREATE OR REPLACE FUNCTION fn_sale_fee_rate(p_sale int) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(t.late_fee_pct_month, fn_setting('late_fee_rate_pct_month'))
    FROM sales s JOIN customers c ON c.id = s.customer_id JOIN customer_types t ON t.id = c.type_id WHERE s.id = p_sale;
$$;

-- ------------------------------------------------------------
-- Price of a shop: area x rate, less discount
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_price(p_shop int, p_discount numeric)
RETURNS TABLE (list_price numeric, net_price numeric, min_booking numeric)
LANGUAGE plpgsql STABLE AS $$
DECLARE v_list numeric; v_net numeric;
BEGIN
  SELECT round(area_sqft * rate_per_sqft, 0) INTO v_list FROM shops WHERE id = p_shop;
  IF v_list IS NULL THEN RAISE EXCEPTION 'Shop % not found', p_shop; END IF;
  IF p_discount < 0 OR p_discount > 100 THEN RAISE EXCEPTION 'Discount must be between 0 and 100 percent'; END IF;
  v_net := round(v_list * (1 - p_discount / 100), 0);
  RETURN QUERY SELECT v_list, v_net, round(v_net * fn_setting('min_booking_pct') / 100, 0);
END $$;

-- ------------------------------------------------------------
-- Installment schedule. Used by both the preview and the real sale,
-- so the screen always shows exactly what will be saved.
-- The last installment absorbs any rounding difference.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_build_schedule(
  p_net numeric, p_booking numeric, p_n int, p_first_due date, p_freq int,
  p_poss numeric DEFAULT 0, p_poss_date date DEFAULT NULL, p_booking_date date DEFAULT current_date
) RETURNS TABLE (seq int, kind text, due_date date, amount numeric)
LANGUAGE plpgsql STABLE AS $$
DECLARE v_rem numeric; v_each numeric; v_last numeric;
BEGIN
  IF p_n < 1 THEN RAISE EXCEPTION 'At least one installment is required'; END IF;
  IF COALESCE(p_freq, 0) < 1 THEN RAISE EXCEPTION 'Installment frequency must be at least 1 month'; END IF;
  IF p_booking <= 0 THEN RAISE EXCEPTION 'Booking amount must be positive'; END IF;
  IF COALESCE(p_poss, 0) > 0 AND p_poss_date IS NULL THEN RAISE EXCEPTION 'Possession date is required when a possession amount is given'; END IF;
  v_rem  := p_net - p_booking - COALESCE(p_poss, 0);
  v_each := round(v_rem / p_n, 0);
  v_last := v_rem - v_each * (p_n - 1);
  IF v_rem <= 0 OR v_each <= 0 OR v_last <= 0 THEN
    RAISE EXCEPTION 'Booking and possession amounts leave no balance for the installments';
  END IF;
  RETURN QUERY
    SELECT 0, 'booking'::text, p_booking_date, p_booking
    UNION ALL
    SELECT g, 'installment'::text, (p_first_due + make_interval(months => (g - 1) * p_freq))::date,
           CASE WHEN g = p_n THEN v_last ELSE v_each END
      FROM generate_series(1, p_n) g
    UNION ALL
    SELECT p_n + 1, 'possession'::text, p_poss_date, p_poss WHERE COALESCE(p_poss, 0) > 0
    ORDER BY 1;
END $$;

-- Keeps sale and shop status in step with payments
CREATE OR REPLACE FUNCTION fn_refresh_sale(p_sale int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_unpaid boolean; v_status text; v_shop int;
BEGIN
  SELECT status, shop_id INTO v_status, v_shop FROM sales WHERE id = p_sale;
  SELECT EXISTS (SELECT 1 FROM installments WHERE sale_id = p_sale AND paid_amount < amount) INTO v_unpaid;
  IF v_status = 'active' AND NOT v_unpaid THEN
    UPDATE sales SET status = 'completed', completed_on = current_date WHERE id = p_sale;
    UPDATE shops SET status = 'sold' WHERE id = v_shop;
  ELSIF v_status = 'completed' AND v_unpaid THEN
    UPDATE sales SET status = 'active', completed_on = NULL WHERE id = p_sale;
    UPDATE shops SET status = 'booked' WHERE id = v_shop;
  END IF;
END $$;

-- ------------------------------------------------------------
-- Create a sale and its installment schedule
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_create_sale(
  p_customer int, p_shop int, p_officer int, p_discount numeric, p_discount_approved boolean,
  p_booking numeric, p_n int, p_first_due date, p_freq int DEFAULT 1,
  p_poss numeric DEFAULT 0, p_poss_date date DEFAULT NULL
) RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_status text; v_list numeric; v_net numeric; v_min numeric; v_id int; v_sum numeric;
BEGIN
  SELECT status INTO v_status FROM shops WHERE id = p_shop FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shop % not found', p_shop; END IF;
  IF v_status <> 'available' THEN RAISE EXCEPTION 'Shop is not available (status: %)', v_status; END IF;
  IF NOT EXISTS (SELECT 1 FROM customers WHERE id = p_customer) THEN RAISE EXCEPTION 'Customer % not found', p_customer; END IF;

  IF p_discount > fn_setting('max_discount_pct_no_approval') AND NOT COALESCE(p_discount_approved, false) THEN
    RAISE EXCEPTION 'Discount above % percent needs manager approval', fn_setting('max_discount_pct_no_approval');
  END IF;
  SELECT list_price, net_price, min_booking INTO v_list, v_net, v_min FROM fn_price(p_shop, p_discount);
  IF p_booking < v_min THEN
    RAISE EXCEPTION 'Booking amount must be at least % percent of the net price (PKR %)', fn_setting('min_booking_pct'), v_min;
  END IF;

  INSERT INTO sales(customer_id, shop_id, officer_id, list_price, discount_pct, net_price)
  VALUES (p_customer, p_shop, p_officer, v_list, p_discount, v_net) RETURNING id INTO v_id;
  INSERT INTO installments(sale_id, seq, kind, due_date, amount)
    SELECT v_id, s.seq, s.kind, s.due_date, s.amount FROM fn_build_schedule(v_net, p_booking, p_n, p_first_due, p_freq, p_poss, p_poss_date) s;

  SELECT sum(amount) INTO v_sum FROM installments WHERE sale_id = v_id;
  IF v_sum <> v_net THEN RAISE EXCEPTION 'Schedule total % does not match net price %', v_sum, v_net; END IF;
  UPDATE shops SET status = 'booked' WHERE id = p_shop;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION fn_cancel_sale(p_sale int, p_reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;
BEGIN
  IF COALESCE(p_reason, '') = '' THEN RAISE EXCEPTION 'A reason is required to cancel a sale'; END IF;
  SELECT * INTO s FROM sales WHERE id = p_sale FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sale % not found', p_sale; END IF;
  IF s.status <> 'active' THEN RAISE EXCEPTION 'Only an active sale can be cancelled (status: %)', s.status; END IF;
  UPDATE sales SET status = 'cancelled', cancel_reason = p_reason WHERE id = p_sale;
  UPDATE shops SET status = 'available' WHERE id = s.shop_id;
END $$;

-- ------------------------------------------------------------
-- Receipts: late fees first, then the oldest installment.
-- Extra money is kept as an advance. Cheques wait until cleared.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_allocate_receipt(p_receipt int) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE r receipts%ROWTYPE; v_left numeric; rec record; v_pay numeric;
BEGIN
  SELECT * INTO r FROM receipts WHERE id = p_receipt FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt % not found', p_receipt; END IF;
  IF r.is_reversed THEN RAISE EXCEPTION 'Receipt % is reversed', p_receipt; END IF;
  IF r.cheque_status IN ('received', 'bounced') THEN RAISE EXCEPTION 'Cheque receipt % is not cleared yet', p_receipt; END IF;
  IF EXISTS (SELECT 1 FROM receipt_allocations WHERE receipt_id = p_receipt) THEN RAISE EXCEPTION 'Receipt % is already allocated', p_receipt; END IF;
  v_left := r.amount;

  FOR rec IN
    SELECT f.id, f.accrued - f.paid - f.waived AS due FROM late_fees f JOIN installments i ON i.id = f.installment_id
     WHERE i.sale_id = r.sale_id AND f.accrued - f.paid - f.waived > 0 ORDER BY i.due_date, i.seq FOR UPDATE OF f
  LOOP
    EXIT WHEN v_left <= 0;
    v_pay := least(v_left, rec.due);
    UPDATE late_fees SET paid = paid + v_pay WHERE id = rec.id;
    INSERT INTO receipt_allocations(receipt_id, fee_id, amount) VALUES (p_receipt, rec.id, v_pay);
    v_left := v_left - v_pay;
  END LOOP;

  FOR rec IN
    SELECT id, amount - paid_amount AS due FROM installments
     WHERE sale_id = r.sale_id AND paid_amount < amount ORDER BY due_date, seq FOR UPDATE
  LOOP
    EXIT WHEN v_left <= 0;
    v_pay := least(v_left, rec.due);
    UPDATE installments SET paid_amount = paid_amount + v_pay WHERE id = rec.id;
    INSERT INTO receipt_allocations(receipt_id, installment_id, amount) VALUES (p_receipt, rec.id, v_pay);
    v_left := v_left - v_pay;
  END LOOP;

  UPDATE receipts SET unallocated = v_left WHERE id = p_receipt;
  PERFORM fn_refresh_sale(r.sale_id);
  RETURN v_left;
END $$;

CREATE OR REPLACE FUNCTION fn_record_receipt(p_sale int, p_amount numeric, p_mode text, p_cheque_no text, p_received_on date, p_user int)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_status text; v_id int;
BEGIN
  SELECT status INTO v_status FROM sales WHERE id = p_sale FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sale % not found', p_sale; END IF;
  IF v_status <> 'active' THEN RAISE EXCEPTION 'Sale % is % and cannot take receipts', p_sale, v_status; END IF;
  IF p_mode = 'cheque' AND COALESCE(p_cheque_no, '') = '' THEN RAISE EXCEPTION 'Cheque number is required'; END IF;
  INSERT INTO receipts(sale_id, amount, mode, cheque_no, cheque_status, received_on, created_by)
  VALUES (p_sale, p_amount, p_mode, p_cheque_no, CASE WHEN p_mode = 'cheque' THEN 'received' ELSE 'na' END,
          COALESCE(p_received_on, current_date), p_user) RETURNING id INTO v_id;
  IF p_mode <> 'cheque' THEN PERFORM fn_allocate_receipt(v_id); END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION fn_clear_cheque(p_receipt int) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE v_status text;
BEGIN
  SELECT cheque_status INTO v_status FROM receipts WHERE id = p_receipt FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt % not found', p_receipt; END IF;
  IF v_status <> 'received' THEN RAISE EXCEPTION 'Only a received cheque can be cleared (status: %)', v_status; END IF;
  UPDATE receipts SET cheque_status = 'cleared' WHERE id = p_receipt;
  RETURN fn_allocate_receipt(p_receipt);
END $$;

-- Receipts are never deleted; mistakes and bounced cheques are reversed with a reason
CREATE OR REPLACE FUNCTION fn_reverse_receipt(p_receipt int, p_reason text, p_bounced boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r receipts%ROWTYPE; a record;
BEGIN
  IF COALESCE(p_reason, '') = '' THEN RAISE EXCEPTION 'A reason is required to reverse a receipt'; END IF;
  SELECT * INTO r FROM receipts WHERE id = p_receipt FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt % not found', p_receipt; END IF;
  IF r.is_reversed THEN RAISE EXCEPTION 'Receipt % is already reversed', p_receipt; END IF;
  FOR a IN SELECT * FROM receipt_allocations WHERE receipt_id = p_receipt LOOP
    IF a.installment_id IS NOT NULL THEN UPDATE installments SET paid_amount = paid_amount - a.amount WHERE id = a.installment_id;
    ELSE UPDATE late_fees SET paid = paid - a.amount WHERE id = a.fee_id; END IF;
  END LOOP;
  UPDATE receipts SET is_reversed = true, reversal_reason = p_reason, unallocated = 0,
         cheque_status = CASE WHEN p_bounced AND mode = 'cheque' THEN 'bounced' ELSE cheque_status END
   WHERE id = p_receipt;
  PERFORM fn_refresh_sale(r.sale_id);
END $$;

-- What a payment of p_amount WOULD do (used by the receipt form before saving)
CREATE OR REPLACE FUNCTION fn_preview_allocation(p_sale int, p_amount numeric)
RETURNS TABLE (kind text, label text, due numeric, applied numeric)
LANGUAGE sql STABLE AS $$
  WITH items AS (
    SELECT 1 AS grp, i.due_date AS dd, i.seq AS sq, 'late fee'::text AS kd,
           ('Late fee on ' || CASE WHEN i.seq = 0 THEN 'booking' ELSE 'installment ' || i.seq END) AS lb,
           f.accrued - f.paid - f.waived AS dv
      FROM late_fees f JOIN installments i ON i.id = f.installment_id
     WHERE i.sale_id = p_sale AND f.accrued - f.paid - f.waived > 0
    UNION ALL
    SELECT 2, i.due_date, i.seq, 'installment'::text,
           CASE WHEN i.seq = 0 THEN 'Booking amount' ELSE 'Installment ' || i.seq END, i.amount - i.paid_amount
      FROM installments i WHERE i.sale_id = p_sale AND i.paid_amount < i.amount
  ), run AS (
    SELECT *, COALESCE(sum(dv) OVER (ORDER BY grp, dd, sq ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before_amt FROM items
  )
  SELECT kd, lb, dv, LEAST(dv, GREATEST(0, p_amount - before_amt)) FROM run ORDER BY grp, dd, sq;
$$;

-- ------------------------------------------------------------
-- Late fees (run nightly). Overdue from the day after the due date.
-- No fee during the grace days. After that: unpaid x monthly rate / 30 per day.
-- Charged on the unpaid balance only; never compounds. Safe to re-run.
-- ------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_accrue_late_fees(p_asof date DEFAULT current_date)
LANGUAGE plpgsql AS $$
DECLARE rec record; v_from date; v_days int;
BEGIN
  FOR rec IN
    SELECT i.id, i.due_date, i.amount - i.paid_amount AS unpaid, f.accrued_through,
           fn_sale_grace(s.id) AS grace, fn_sale_fee_rate(s.id) AS rate
      FROM installments i JOIN sales s ON s.id = i.sale_id AND s.status = 'active'
      LEFT JOIN late_fees f ON f.installment_id = i.id
     WHERE i.paid_amount < i.amount
  LOOP
    CONTINUE WHEN rec.due_date + rec.grace >= p_asof;
    v_from := greatest(COALESCE(rec.accrued_through, rec.due_date + rec.grace), rec.due_date + rec.grace);
    v_days := p_asof - v_from;
    CONTINUE WHEN v_days <= 0;
    INSERT INTO late_fees(installment_id, accrued, accrued_through)
    VALUES (rec.id, round(rec.unpaid * rec.rate / 100 / 30 * v_days, 2), p_asof)
    ON CONFLICT (installment_id) DO UPDATE
      SET accrued = late_fees.accrued + EXCLUDED.accrued, accrued_through = EXCLUDED.accrued_through;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION fn_waive_fee(p_fee int, p_amount numeric, p_reason text) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE f late_fees%ROWTYPE;
BEGIN
  IF COALESCE(p_reason, '') = '' THEN RAISE EXCEPTION 'A reason is required to waive a late fee'; END IF;
  SELECT * INTO f FROM late_fees WHERE id = p_fee FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Late fee % not found', p_fee; END IF;
  IF p_amount <= 0 OR p_amount > f.accrued - f.paid - f.waived THEN
    RAISE EXCEPTION 'Waiver must be between 0 and the outstanding fee (PKR %)', f.accrued - f.paid - f.waived;
  END IF;
  UPDATE late_fees SET waived = waived + p_amount, waive_reason = p_reason WHERE id = p_fee;
  RETURN f.accrued - f.paid - f.waived - p_amount;
END $$;

-- ------------------------------------------------------------
-- Follow-ups and promises to pay
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_log_followup(
  p_sale int, p_officer int, p_channel text, p_note text, p_outcome text,
  p_promise_date date DEFAULT NULL, p_promise_amount numeric DEFAULT NULL
) RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_id int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sales WHERE id = p_sale) THEN RAISE EXCEPTION 'Sale % not found', p_sale; END IF;
  IF COALESCE(p_outcome, '') = '' THEN RAISE EXCEPTION 'An outcome is required for every follow-up'; END IF;
  IF p_promise_date IS NOT NULL AND (p_promise_amount IS NULL OR p_promise_amount <= 0) THEN RAISE EXCEPTION 'A promise to pay needs an amount'; END IF;
  INSERT INTO followups(sale_id, officer_id, channel, note, outcome, promise_date, promise_amount, promise_status)
  VALUES (p_sale, p_officer, p_channel, p_note, p_outcome, p_promise_date, p_promise_amount,
          CASE WHEN p_promise_date IS NULL THEN 'none' ELSE 'open' END) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE PROCEDURE sp_evaluate_promises(p_asof date DEFAULT current_date)
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE followups f
     SET promise_status = CASE WHEN (
           SELECT COALESCE(sum(r.amount), 0) FROM receipts r
            WHERE r.sale_id = f.sale_id AND NOT r.is_reversed AND r.cheque_status <> 'bounced' AND r.received_on >= f.created_at::date
         ) >= f.promise_amount THEN 'kept' ELSE 'broken' END
   WHERE f.promise_status = 'open' AND f.promise_date < p_asof;
END $$;

-- ------------------------------------------------------------
-- Recovery status views
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW v_installment_status AS
SELECT i.id AS installment_id, i.sale_id, i.seq, i.kind, i.due_date, i.amount, i.paid_amount,
       i.amount - i.paid_amount AS unpaid,
       CASE WHEN i.paid_amount >= i.amount THEN 'complete'
            WHEN i.due_date < current_date THEN 'overdue'
            ELSE 'pending' END AS status,
       CASE WHEN i.paid_amount < i.amount THEN greatest(current_date - i.due_date, 0) ELSE 0 END AS days_late,
       COALESCE(f.accrued - f.paid - f.waived, 0) AS fee_due,
       f.id AS fee_id
  FROM installments i LEFT JOIN late_fees f ON f.installment_id = i.id;

-- One row per sale (cancelled sales are excluded): the main recovery list
CREATE OR REPLACE VIEW v_sale_status AS
SELECT s.id AS sale_id, c.id AS customer_id, c.name AS customer, c.phone, c.whatsapp, c.opt_out,
       t.id AS type_id, t.name AS customer_type,
       sh.id AS shop_id, sh.shop_no, fl.id AS floor_id, fl.name AS floor, fl.sort_order AS floor_order,
       s.net_price, s.discount_pct, s.officer_id, o.name AS officer, s.sold_on, s.completed_on,
       a.received, a.balance, a.overdue_amount, a.pending_amount, a.max_days_late, a.next_due, a.fee_due,
       fn_sale_grace(s.id) AS grace_days,
       CASE WHEN a.balance = 0 THEN 'complete'
            WHEN a.overdue_amount > 0 THEN 'overdue'
            ELSE 'pending' END AS status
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

-- Alerts of three kinds: pending (due soon), overdue, complete (recently finished)
CREATE OR REPLACE VIEW v_alerts AS
SELECT 'overdue'::text AS kind, v.sale_id, ss.customer, ss.customer_type, ss.shop_no, ss.floor, ss.officer,
       v.unpaid AS amount, v.due_date, v.days_late,
       CASE WHEN v.days_late > 60 THEN 'high' WHEN v.days_late > 30 THEN 'medium' ELSE 'low' END AS severity,
       ss.customer || ' (' || ss.shop_no || '): PKR ' || to_char(v.unpaid, 'FM999,999,999,999') || ' overdue by ' || v.days_late || ' days' AS message
  FROM v_installment_status v JOIN v_sale_status ss ON ss.sale_id = v.sale_id WHERE v.status = 'overdue'
UNION ALL
SELECT 'pending', v.sale_id, ss.customer, ss.customer_type, ss.shop_no, ss.floor, ss.officer,
       v.unpaid, v.due_date, 0, 'low',
       ss.customer || ' (' || ss.shop_no || '): PKR ' || to_char(v.unpaid, 'FM999,999,999,999') || ' due on ' || to_char(v.due_date, 'DD Mon YYYY')
  FROM v_installment_status v JOIN v_sale_status ss ON ss.sale_id = v.sale_id
 WHERE v.status = 'pending' AND v.due_date <= current_date + fn_setting('alert_days_before_due')::int
UNION ALL
SELECT 'complete', ss.sale_id, ss.customer, ss.customer_type, ss.shop_no, ss.floor, ss.officer,
       ss.net_price, ss.completed_on, 0, 'low',
       ss.customer || ' (' || ss.shop_no || '): fully paid, PKR ' || to_char(ss.net_price, 'FM999,999,999,999') || ' recovered'
  FROM v_sale_status ss
 WHERE ss.status = 'complete' AND ss.completed_on >= current_date - fn_setting('complete_alert_days')::int;

-- ------------------------------------------------------------
-- Dashboard numbers. Optional filters: floor and customer type.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_dashboard(p_floor int DEFAULT NULL, p_type int DEFAULT NULL, p_officer int DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH s AS (
    SELECT * FROM v_sale_status
     WHERE (p_floor IS NULL OR floor_id = p_floor) AND (p_type IS NULL OR type_id = p_type) AND (p_officer IS NULL OR officer_id = p_officer)
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object(
        'sales', count(*), 'sale_value', COALESCE(sum(net_price), 0), 'received', COALESCE(sum(received), 0),
        'balance', COALESCE(sum(balance), 0), 'overdue_amount', COALESCE(sum(overdue_amount), 0),
        'pending_amount', COALESCE(sum(pending_amount), 0), 'late_fees', COALESCE(sum(fee_due), 0)) FROM s),
    'by_status', (SELECT COALESCE(jsonb_object_agg(status, jsonb_build_object('count', n, 'amount', amt)), '{}'::jsonb)
                    FROM (SELECT status, count(*) AS n,
                                 CASE status WHEN 'complete' THEN sum(net_price) WHEN 'overdue' THEN sum(overdue_amount) ELSE sum(pending_amount) END AS amt
                            FROM s GROUP BY status) x),
    'by_floor', (SELECT COALESCE(jsonb_agg(jsonb_build_object('floor', floor, 'floor_id', floor_id,
                        'complete', complete, 'pending', pending, 'overdue', overdue) ORDER BY floor_order), '[]'::jsonb)
                   FROM (SELECT floor, floor_id, floor_order,
                                count(*) FILTER (WHERE status = 'complete') AS complete,
                                count(*) FILTER (WHERE status = 'pending') AS pending,
                                count(*) FILTER (WHERE status = 'overdue') AS overdue FROM s GROUP BY floor, floor_id, floor_order) f),
    'by_type', (SELECT COALESCE(jsonb_agg(jsonb_build_object('type', customer_type, 'type_id', type_id,
                        'complete', complete, 'pending', pending, 'overdue', overdue) ORDER BY type_id), '[]'::jsonb)
                  FROM (SELECT customer_type, type_id,
                               count(*) FILTER (WHERE status = 'complete') AS complete,
                               count(*) FILTER (WHERE status = 'pending') AS pending,
                               count(*) FILTER (WHERE status = 'overdue') AS overdue FROM s GROUP BY customer_type, type_id) t)
  );
$$;

-- ------------------------------------------------------------
-- Reminders by SMS and WhatsApp
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_reminder_message(p_installment int, p_asof date DEFAULT current_date) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN p_asof < i.due_date THEN format('Dear %s, your installment of PKR %s for shop %s is due on %s. Please pay on time.', c.name, to_char(i.amount - i.paid_amount, 'FM999,999,999,999'), sh.shop_no, to_char(i.due_date, 'DD Mon YYYY'))
    WHEN p_asof = i.due_date THEN format('Dear %s, your installment of PKR %s for shop %s is due today. Thank you.', c.name, to_char(i.amount - i.paid_amount, 'FM999,999,999,999'), sh.shop_no)
    WHEN p_asof - i.due_date < g.grace THEN format('Dear %s, your installment of PKR %s for shop %s is %s days overdue. Please pay within the grace period to avoid a late fee.', c.name, to_char(i.amount - i.paid_amount, 'FM999,999,999,999'), sh.shop_no, p_asof - i.due_date)
    WHEN p_asof - i.due_date = g.grace THEN format('Dear %s, your grace period for PKR %s (shop %s) ends today. A late fee applies from tomorrow.', c.name, to_char(i.amount - i.paid_amount, 'FM999,999,999,999'), sh.shop_no)
    ELSE format('Dear %s, your installment of PKR %s for shop %s is %s days overdue and a late fee of PKR %s has been added. Please contact %s.', c.name, to_char(i.amount - i.paid_amount, 'FM999,999,999,999'), sh.shop_no, p_asof - i.due_date, to_char(COALESCE(f.accrued - f.paid - f.waived, 0), 'FM999,999,999,999'), o.name)
  END
  FROM installments i JOIN sales s ON s.id = i.sale_id JOIN customers c ON c.id = s.customer_id JOIN shops sh ON sh.id = s.shop_id
  JOIN users o ON o.id = s.officer_id LEFT JOIN late_fees f ON f.installment_id = i.id
  CROSS JOIN LATERAL (SELECT fn_sale_grace(s.id) AS grace) g
  WHERE i.id = p_installment;
$$;

-- Schedule: 3 days before due, due date, day 7, last grace day, first fee day, then weekly. Opted-out customers are skipped.
CREATE OR REPLACE FUNCTION fn_queue_reminders(p_asof date DEFAULT current_date) RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_before int := fn_setting('reminder_days_before_due')::int; n int;
BEGIN
  INSERT INTO reminders(sale_id, installment_id, channel, reminder_date, message)
  SELECT d.sale_id, d.installment_id, ch.channel, p_asof, fn_reminder_message(d.installment_id, p_asof)
    FROM (
      SELECT i.id AS installment_id, s.id AS sale_id, p_asof - i.due_date AS off, fn_sale_grace(s.id) AS grace
        FROM installments i JOIN sales s ON s.id = i.sale_id AND s.status = 'active'
        JOIN customers c ON c.id = s.customer_id AND NOT c.opt_out
       WHERE i.paid_amount < i.amount
    ) d CROSS JOIN (VALUES ('sms'), ('whatsapp')) AS ch(channel)
   WHERE d.off = -v_before OR d.off IN (0, 7, d.grace, d.grace + 1) OR (d.off > d.grace + 1 AND (d.off - (d.grace + 1)) % 7 = 0)
  ON CONFLICT (installment_id, channel, reminder_date) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE PROCEDURE sp_nightly_job(p_asof date DEFAULT current_date)
LANGUAGE plpgsql AS $$
BEGIN
  CALL sp_accrue_late_fees(p_asof);
  CALL sp_evaluate_promises(p_asof);
  PERFORM fn_queue_reminders(p_asof);
END $$;
