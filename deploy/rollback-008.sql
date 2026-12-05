-- Returns a TeamFlow database from schema v8 (connected sign-in) to schema v7 so the v7 API passes its exact-version
-- health check. Run as teamflow_migrator on the dedicated release database, after stopping the API and taking a backup.
--
-- This is for a database that never held connected sign-in data. Once an identity is linked, a one-time link code
-- exists or a member has no password, in-place rollback would destroy evidence or leave members who cannot sign in, so
-- the script refuses. In that case restore the backup taken before migration 008 and reconcile receipts after it.
BEGIN;
DO $$
BEGIN
  IF current_user <> 'teamflow_migrator' THEN
    RAISE EXCEPTION 'Run the rollback as the migration owner';
  END IF;
  IF (SELECT max(version) FROM schema_migrations) IS DISTINCT FROM 8 THEN
    RAISE EXCEPTION 'The schema is not at version 8';
  END IF;
  IF EXISTS (SELECT 1 FROM identity_links) OR EXISTS (SELECT 1 FROM link_codes)
     OR EXISTS (SELECT 1 FROM memberships WHERE password_hash IS NULL) THEN
    RAISE EXCEPTION 'Connected sign-in data exists. Restore the backup taken before migration 008 instead';
  END IF;
END
$$;
DROP TABLE link_codes;
DROP TABLE identity_links;
ALTER TABLE memberships ALTER COLUMN password_hash SET NOT NULL;
DELETE FROM schema_migrations WHERE version = 8;
COMMIT;
