import { readFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import type pg from "pg"
import { databaseUrl, inTransaction, openDatabase, openReleaseDatabase, type Transaction } from "./db.ts"

const migrations = [
  "001_workforce.sql",
  "002_schedule_scope.sql",
  "003_timeclock.sql",
  "004_timesheets.sql",
  "005_tasks.sql",
  "006_offline_reconciliation.sql",
  "007_timesheet_pages.sql",
  "008_identity_links.sql",
]
export const schemaVersion = migrations.length

export async function migrate(pool: pg.Pool, target = schemaVersion) {
  if (!Number.isInteger(target) || target < 1 || target > schemaVersion) {
    throw new Error("Unknown TeamFlow schema target.")
  }
  const scripts = await Promise.all(
    migrations.slice(0, target).map((file) => readFile(new URL(`../migrations/${file}`, import.meta.url), "utf8")),
  )
  await inTransaction(pool, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(424658204)")
    await tx.query("CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)")
    const existing = await tx.query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")
    const version = existing.rows[0]?.version ?? 0
    if (version > target) throw new Error("TeamFlow database schema is newer than the migration target.")
    for (const [index, script] of scripts.entries()) {
      if (index < version) continue
      if (index === 0) await installWorkforceSchema(tx, script)
      else await tx.query(script)
      await tx.query("INSERT INTO schema_migrations (version) VALUES ($1)", [index + 1])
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const release = process.argv.includes("--release")
  const pool = release
    ? openReleaseDatabase(process.env, "migration")
    : openDatabase(databaseUrl(process.env.TEAMFLOW_MIGRATION_URL, "local"))
  try {
    await migrate(pool)
    console.log(`TeamFlow schema v${schemaVersion} is ready.`)
  } catch (error) {
    if (!release) throw error
    throw new Error("TeamFlow release migration failed. Check the isolated database, permissions and btree_gist.")
  } finally {
    await pool.end()
  }
}
