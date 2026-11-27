import { readFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import type pg from "pg"
import { databaseUrl, inTransaction, openDatabase, type Transaction } from "./db.ts"

export const schemaVersion = 5

export async function migrate(pool: pg.Pool) {
  const [workforce, scope, timeclock, timesheets, tasks] = await Promise.all([
    readFile(new URL("../migrations/001_workforce.sql", import.meta.url), "utf8"),
    readFile(new URL("../migrations/002_schedule_scope.sql", import.meta.url), "utf8"),
    readFile(new URL("../migrations/003_timeclock.sql", import.meta.url), "utf8"),
    readFile(new URL("../migrations/004_timesheets.sql", import.meta.url), "utf8"),
    readFile(new URL("../migrations/005_tasks.sql", import.meta.url), "utf8"),
  ])
  await inTransaction(pool, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(424658204)")
    await tx.query("CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)")
    const existing = await tx.query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")
    const version = existing.rows[0]?.version ?? 0
    if (version > schemaVersion) throw new Error("TeamFlow database schema is newer than this app.")
    if (version === 0) await installWorkforceSchema(tx, workforce)
    if (version < 2) {
      await tx.query(scope)
      await tx.query("INSERT INTO schema_migrations (version) VALUES (2)")
    }
    if (version < 3) {
      await tx.query(timeclock)
      await tx.query("INSERT INTO schema_migrations (version) VALUES (3)")
    }
    if (version < 4) {
      await tx.query(timesheets)
      await tx.query("INSERT INTO schema_migrations (version) VALUES (4)")
    }
    if (version < 5) {
      await tx.query(tasks)
      await tx.query("INSERT INTO schema_migrations (version) VALUES (5)")
    }
  })
}

async function installWorkforceSchema(tx: Transaction, schema: string) {
  await tx.query(schema)
  await tx.query(`GRANT SELECT ON businesses, locations, memberships, location_grants, bootstrap_codes,
      enrollment_codes, sessions, shifts, shift_revisions, command_receipts, audit_events, schema_migrations TO teamflow_app`)
  await tx.query(`GRANT INSERT ON businesses, locations, memberships, location_grants, enrollment_codes,
      sessions, shifts, shift_revisions, command_receipts, audit_events TO teamflow_app`)
  await tx.query(`GRANT UPDATE (revoked_at) ON memberships TO teamflow_app;
      GRANT UPDATE (used_at) ON bootstrap_codes, enrollment_codes TO teamflow_app;
      GRANT UPDATE (current_revision, visible_revision, published_start, published_end) ON shifts TO teamflow_app;
      GRANT UPDATE (expires_at), DELETE ON sessions TO teamflow_app`)
  await tx.query("INSERT INTO schema_migrations (version) VALUES (1)")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = openDatabase(databaseUrl(process.env.TEAMFLOW_MIGRATION_URL, "local"))
  try {
    await migrate(pool)
    console.log(`TeamFlow schema v${schemaVersion} is ready.`)
  } finally {
    await pool.end()
  }
}
