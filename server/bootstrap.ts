import { databaseUrl, inTransaction, openDatabase, openReleaseDatabase } from "./db.ts"
import { issueBootstrap } from "./identity.ts"

const release = process.argv.includes("--release")
if (release && (process.env.TEAMFLOW_RELEASE_ALLOW_BOOTSTRAP !== "1" || !process.stdout.isTTY)) {
  throw new Error("Release bootstrap requires temporary operator enablement and an interactive terminal.")
}
const pool = release
  ? openReleaseDatabase(process.env, "migration")
  : openDatabase(databaseUrl(process.env.TEAMFLOW_MIGRATION_URL, "local"))
try {
  const code = await inTransaction(pool, issueBootstrap)
  // The owner copies this single-use secret directly into the local app. Do not redirect this output.
  process.stdout.write(`TeamFlow setup code (15 minutes): ${code}\n`)
} catch (error) {
  console.error(!release && error instanceof Error ? error.message : "TeamFlow setup failed.")
  process.exitCode = 1
} finally {
  await pool.end()
}
