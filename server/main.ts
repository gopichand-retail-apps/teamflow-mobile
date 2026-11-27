import { databaseUrl, openDatabase } from "./db.ts"
import { teamflowServer } from "./http.ts"
import { schemaVersion } from "./migrate.ts"

const port = Number(process.env.TEAMFLOW_API_PORT ?? 5751)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid TeamFlow API port.")
const pool = openDatabase(databaseUrl(process.env.TEAMFLOW_DATABASE_URL, "local"))
pool.on("error", () => console.error(JSON.stringify({ event: "database.idle_error" })))

try {
  const result = await pool.query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")
  if (result.rows[0]?.version !== schemaVersion) throw new Error("Unexpected TeamFlow schema.")
} catch {
  await pool.end()
  throw new Error("TeamFlow database is unavailable or needs migration.")
}

const server = teamflowServer(pool)
server.on("error", async () => {
  console.error("The TeamFlow loopback listener could not start.")
  await pool.end()
  process.exitCode = 1
})
server.listen(port, "127.0.0.1", () => console.log(`TeamFlow API is ready at http://127.0.0.1:${port}`))
function shutdown() {
  server.close(() => {
    void pool.end()
  })
}
process.once("SIGTERM", shutdown)
process.once("SIGINT", shutdown)
