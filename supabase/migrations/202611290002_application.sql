SET search_path = app, pg_catalog;

ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN auth_user_id uuid UNIQUE REFERENCES auth.users(id);
ALTER TABLE customers ADD COLUMN email text;
ALTER TABLE customers ADD COLUMN created_by integer REFERENCES users(id);
ALTER TABLE audit_log ADD COLUMN actor_user_id integer REFERENCES users(id);
CREATE INDEX ix_users_auth ON users(auth_user_id) WHERE active;
CREATE INDEX ix_customers_name ON customers(lower(name), id);
CREATE INDEX ix_reminders_dispatch ON reminders(status, reminder_date, id);
CREATE INDEX ix_allocations_receipt ON receipt_allocations(receipt_id);
CREATE INDEX ix_installments_sale ON installments(sale_id);

CREATE TABLE business_profile (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 organization text NOT NULL, description text NOT NULL, website text NOT NULL,
 email text NOT NULL, phone text NOT NULL, mobile text NOT NULL, address text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO business_profile(organization,description,website,email,phone,mobile,address) VALUES
 ('Aero Group of Companies','Karachi-based property developer with commercial, retail, and residential projects',
 'https://aerogroupintl.com/','info@aerogroupintl.com','+92 21 36820082','+92 333 0323318',
 'D-99, Block-5, Federal B Area, Near Tahir Villas Chowrangi, Karachi, Pakistan');

CREATE OR REPLACE FUNCTION fn_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO audit_log(table_name,row_id,action,old_data,new_data,actor_user_id)
 VALUES(TG_TABLE_NAME,COALESCE(to_jsonb(NEW)->>'id',to_jsonb(OLD)->>'id'),TG_OP,
 CASE WHEN TG_OP IN('UPDATE','DELETE') THEN to_jsonb(OLD) END,
 CASE WHEN TG_OP IN('INSERT','UPDATE') THEN to_jsonb(NEW) END,
 NULLIF(current_setting('app.actor_id',true),'')::integer);
 RETURN NULL;
END $$;
CREATE TRIGGER trg_audit_customers AFTER INSERT OR UPDATE OR DELETE ON customers FOR EACH ROW EXECUTE FUNCTION fn_audit();
-- Do not copy password hashes or staff email into operational audit records.
CREATE OR REPLACE FUNCTION fn_audit_staff() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO audit_log(table_name,row_id,action,old_data,new_data,actor_user_id)
 VALUES('users',NEW.id::text,TG_OP,
 CASE WHEN TG_OP='UPDATE' THEN jsonb_build_object('role',OLD.role,'active',OLD.active) END,
 jsonb_build_object('role',NEW.role,'active',NEW.active),NULLIF(current_setting('app.actor_id',true),'')::integer);
 RETURN NULL;
END $$;
CREATE TRIGGER trg_audit_staff AFTER INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION fn_audit_staff();
CREATE TRIGGER trg_audit_business AFTER UPDATE ON business_profile FOR EACH ROW EXECUTE FUNCTION fn_audit();

ALTER TABLE reminders DROP CONSTRAINT reminders_channel_check;
ALTER TABLE reminders ADD CONSTRAINT reminders_channel_check CHECK(channel IN('sms','whatsapp','email'));
ALTER TABLE reminders DROP CONSTRAINT reminders_status_check;
ALTER TABLE reminders ADD CONSTRAINT reminders_status_check CHECK(status IN('queued','processing','sent','failed','skipped','simulated','uncertain'));
ALTER TABLE reminders ADD COLUMN attempts integer NOT NULL DEFAULT 0;
ALTER TABLE reminders ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE reminders ADD COLUMN claimed_at timestamptz;
ALTER TABLE reminders ADD COLUMN claim_id uuid;
ALTER TABLE reminders ADD COLUMN recipient text;
ALTER TABLE reminders ADD COLUMN provider_id text;
CREATE INDEX ix_reminders_claim ON reminders(next_attempt_at,id) WHERE status='queued';
CREATE TABLE job_runs(id bigserial PRIMARY KEY,kind text NOT NULL,started_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,result jsonb,error text);
CREATE TABLE command_keys(key uuid PRIMARY KEY,actor_id integer NOT NULL REFERENCES users(id),path text NOT NULL,request_hash text NOT NULL,response jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mail_rate_slots(id bigserial PRIMARY KEY,claimed_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ix_mail_rate ON mail_rate_slots(claimed_at);

ALTER FUNCTION fn_queue_reminders(date) RENAME TO fn_queue_demo_reminders;
CREATE FUNCTION fn_queue_reminders(p_asof date DEFAULT current_date) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_demo integer;v_email integer;
BEGIN
 v_demo:=fn_queue_demo_reminders(p_asof);
 UPDATE reminders SET status='simulated' WHERE reminder_date=p_asof AND channel IN('sms','whatsapp') AND status='queued';
 INSERT INTO reminders(sale_id,installment_id,channel,reminder_date,message,recipient)
 SELECT r.sale_id,r.installment_id,'email',p_asof,r.message,c.email
 FROM reminders r JOIN sales s ON s.id=r.sale_id JOIN customers c ON c.id=s.customer_id
 WHERE r.reminder_date=p_asof AND r.channel='sms' AND NOT c.opt_out AND c.email IS NOT NULL AND s.status='active'
 ON CONFLICT(installment_id,channel,reminder_date) DO NOTHING;
 GET DIAGNOSTICS v_email=ROW_COUNT;
 RETURN v_demo+v_email;
END $$;

CREATE FUNCTION run_nightly(p_asof date DEFAULT (now() AT TIME ZONE 'Asia/Karachi')::date) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_id bigint;v_result jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(16002);
 INSERT INTO job_runs(kind) VALUES('nightly') RETURNING id INTO v_id;
 CALL sp_nightly_job(p_asof);
 SELECT jsonb_build_object('asof',p_asof,'queued',count(*) FILTER(WHERE status='queued'),'simulated',count(*) FILTER(WHERE status='simulated')) INTO v_result FROM reminders WHERE reminder_date=p_asof;
 UPDATE job_runs SET finished_at=now(),result=v_result WHERE id=v_id;
 RETURN v_result;
END $$;

-- Convert JSON monetary leaves in SQL before pg's JSON parser can turn them into floats.
CREATE FUNCTION api_dashboard(p_floor integer DEFAULT NULL,p_type integer DEFAULT NULL,p_officer integer DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE AS $$
 WITH x AS(SELECT fn_dashboard(p_floor,p_type,p_officer) d)
 SELECT d || jsonb_build_object(
 'totals',(SELECT jsonb_object_agg(key,CASE WHEN key='sales' THEN value ELSE to_jsonb(value #>> '{}') END) FROM jsonb_each(d->'totals')),
 'by_status',(SELECT COALESCE(jsonb_object_agg(key,value || jsonb_build_object('amount',value->>'amount')),'{}'::jsonb) FROM jsonb_each(d->'by_status')))
 FROM x;
$$;

-- Fix each function's resolution without changing its financial calculations.
DO $$ DECLARE r record;BEGIN
 FOR r IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.prokind IN('f','p') LOOP
  EXECUTE format('ALTER ROUTINE %s SET search_path = app, pg_catalog',r.signature);
 END LOOP;
END $$;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA app FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
REVOKE EXECUTE ON ALL PROCEDURES IN SCHEMA app FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
