-- Only operational counters and leases are persisted. Conversation content stays in memory.
CREATE TABLE app.ai_usage (
  staff_id integer NOT NULL REFERENCES app.users(id),
  business_date date NOT NULL,
  questions integer NOT NULL DEFAULT 0 CHECK (questions >= 0),
  minute_start timestamptz NOT NULL DEFAULT date_trunc('minute',now()),
  minute_questions integer NOT NULL DEFAULT 0,
  lease_id uuid,
  lease_until timestamptz,
  PRIMARY KEY (staff_id,business_date)
);
REVOKE ALL ON app.ai_usage FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON app.ai_usage FROM anon,authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aero_runtime') THEN
    GRANT SELECT,INSERT,UPDATE ON app.ai_usage TO aero_runtime;
  END IF;
END $$;
