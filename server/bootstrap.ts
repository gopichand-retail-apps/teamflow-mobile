import { databaseUrl, inTransaction, openDatabase } from "./db.ts"
import { issueBootstrap } from "./identity.ts"

const pool = openDatabase(databaseUrl(process.env.TEAMFLOW_MIGRATION_URL, "local"))
try {
  const code = await inTransaction(pool, issueBootstrap)
  // The owner copies this single-use secret directly into the local app. Do not redirect this output.
  process.stdout.write(`TeamFlow setup code (15 minutes): ${code}\n`)
} catch (error) {
  console.error(error instanceof Error ? error.message : "TeamFlow setup failed.")
  process.exitCode = 1
} finally {
  await pool.end()
}
