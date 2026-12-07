-- Run as the owner of an approved, dedicated TeamFlow database after the
-- operator has provisioned the two distinct logins through protected tooling.
BEGIN;
DO $$
BEGIN
  IF current_database() NOT IN ('teamflow_rehearsal', 'teamflow_staging', 'teamflow_production')
     OR current_user <> 'teamflow_migrator' THEN
    RAISE EXCEPTION 'Use the migration owner in a dedicated TeamFlow release database';
  END IF;
  EXECUTE format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO teamflow_app', current_database());
END
$$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, teamflow_app;
GRANT USAGE ON SCHEMA public TO teamflow_app;
COMMIT;
