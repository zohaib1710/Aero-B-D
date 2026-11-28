-- ============================================================
-- Shop Sales Recovery Module (PostgreSQL 12+)
-- 01_schema.sql : tables, constraints, indexes, audit trigger
-- Floors run from Basement to 5th floor. At most 3 customer types.
-- Recovery status: pending, overdue, complete.
-- ============================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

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
