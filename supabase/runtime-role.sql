-- Run as the migration administrator. Set the password separately using a secure SQL client.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aero_runtime') THEN CREATE ROLE aero_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;END IF;END $$;
REVOKE ALL ON SCHEMA app FROM anon,authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA app FROM anon,authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM anon,authenticated;
GRANT USAGE ON SCHEMA app TO aero_runtime;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA app TO aero_runtime;
REVOKE UPDATE ON app.sale_versions,app.installment_adjustments,app.shop_rate_history,app.construction_events,app.terms_versions,app.sale_documents FROM aero_runtime;
GRANT DELETE ON app.customer_types,app.mail_rate_slots TO aero_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA app TO aero_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO aero_runtime;
GRANT EXECUTE ON ALL PROCEDURES IN SCHEMA app TO aero_runtime;
REVOKE EXECUTE ON FUNCTION app.fn_create_sale(int,int,int,numeric,boolean,numeric,int,date,int,numeric,date,integer),app.fn_record_receipt(int,numeric,text,text,date,int),app.fn_clear_cheque(int),app.fn_allocate_receipt(int),app.fn_reverse_receipt(int,text,boolean) FROM aero_runtime;
ALTER ROLE aero_runtime SET search_path=app,pg_catalog;
ALTER ROLE aero_runtime SET timezone='Asia/Karachi';
ALTER ROLE aero_runtime SET statement_timeout='15s';

GRANT SELECT,UPDATE ON app.document_pricing_settings TO aero_runtime;
