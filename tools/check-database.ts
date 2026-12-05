// Qualifies the PostgreSQL service named by the TEAMFLOW_RELEASE_* settings. It uses the runtime login, reads the
// catalog and sets only transaction-local values, so it is safe against a staging or production database.
//   node tools/check-database.ts
// Provider-neutral: it asks what TeamFlow needs (an unprivileged login, row security, scope that ends with each
// transaction), not which vendor runs the server. Run it on the pooled connection string, then on the direct one.
import { readdirSync, readFileSync } from "node:fs"
import { checkDatabase, poolingHazards } from "../server/database-check.ts"
import { openReleaseDatabase } from "../server/db.ts"
import { schemaVersion } from "../server/migrate.ts"
import { releaseProfile } from "../server/release-config.ts"

let pool: ReturnType<typeof openReleaseDatabase> | undefined
try {
  const profile = releaseProfile(process.env)
  pool = openReleaseDatabase(process.env, "runtime")
  const sources = readdirSync(new URL("../server/", import.meta.url))
    .filter((file) => file.endsWith(".ts") && file !== "database-check.ts")
    .map((file) => ({
      path: `server/${file}`,
      text: readFileSync(new URL(`../server/${file}`, import.meta.url), "utf8"),
    }))
  const checks = [...(await checkDatabase(pool, { tls: true, schemaVersion })), poolingHazards(sources)]
  console.log(`TeamFlow database qualification, ${profile} profile`)
  for (const check of checks) console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name}: ${check.detail}`)
  const failed = checks.filter((check) => !check.ok).length
  console.log(failed ? `${failed} of ${checks.length} checks failed.` : `All ${checks.length} checks passed.`)
  process.exitCode = failed ? 1 : 0
} catch (error) {
  // Settings errors name the setting to fix and never contain a secret. A connection error is reported generically.
  const settings = error instanceof Error && /^(Set |TEAMFLOW_|Provide )|must use|Select/.test(error.message)
  console.error(settings ? (error as Error).message : "TeamFlow database qualification could not connect.")
  process.exitCode = 1
} finally {
  await pool?.end()
}
