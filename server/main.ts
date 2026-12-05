import { databaseUrl, inTransaction, openDatabase, openReleaseDatabase } from "./db.ts"
import { createVerifier } from "./federation.ts"
import { teamflowServer } from "./http.ts"
import { schemaVersion } from "./migrate.ts"
import { localIdentitySettings, releaseHttpSettings, releaseIdentitySettings } from "./release-config.ts"

const release = process.argv.includes("--release") ? releaseHttpSettings(process.env) : undefined
const identity = release ? releaseIdentitySettings(process.env) : localIdentitySettings(process.env)
const port = release?.port ?? Number(process.env.TEAMFLOW_API_PORT ?? 5751)
if (!Number.isInteger(port) || port < (release ? 1 : 1024) || port > 65535) {
  throw new Error("Invalid TeamFlow API port.")
}
const pool = release
  ? openReleaseDatabase(process.env, "runtime")
  : openDatabase(databaseUrl(process.env.TEAMFLOW_DATABASE_URL, "local"))
pool.on("error", () => console.error(JSON.stringify({ event: "database.idle_error" })))

try {
  await inTransaction(pool, async (tx) => {
    const result = await tx.query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")
    if (result.rows[0]?.version !== schemaVersion) throw new Error("Unexpected TeamFlow schema.")
    if (!release) return
    const role = await tx.query(`
      SELECT EXISTS (
        SELECT FROM pg_roles WHERE rolname = current_user AND rolname = 'teamflow_app'
          AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      ) AND NOT pg_has_role('teamflow_migrator', 'MEMBER')
        AND NOT has_schema_privilege(current_user, 'public', 'CREATE')
        AND EXISTS (SELECT FROM pg_extension WHERE extname = 'btree_gist')
        AND row_security_active('public.shifts')
        AND row_security_active('public.time_entries')
        AND row_security_active('public.timesheets')
        AND row_security_active('public.tasks') AS ready`)
    if (!role.rows[0]?.ready) throw new Error("The TeamFlow runtime role or schema is unsafe.")
  })
} catch {
  await pool.end()
  throw new Error("TeamFlow database, migration version or runtime permissions are unavailable.")
}

const server = teamflowServer(pool, release, {
  passwords: identity.passwords,
  verifier: identity.federation ? createVerifier(identity.federation) : undefined,
})
server.on("error", async () => {
  console.error("The TeamFlow API listener could not start.")
  await pool.end()
  process.exitCode = 1
})
server.listen(port, release?.bind ?? "127.0.0.1", () =>
  console.log(`TeamFlow API is ready at ${release?.origin.origin ?? `http://127.0.0.1:${port}`}`),
)
function shutdown() {
  server.close(() => {
    void pool.end()
  })
}
process.once("SIGTERM", shutdown)
process.once("SIGINT", shutdown)
