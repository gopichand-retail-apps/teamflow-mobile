import { randomBytes } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import pg from "pg"

const settings = new URL("../.local/connection.env", import.meta.url)
const bootSecret = new URL("../.local/cluster.setup", import.meta.url)
const secret = (await readFile(bootSecret, "utf8")).trim()
if (secret.length !== 44) throw new Error("Invalid local PostgreSQL bootstrap settings.")
const client = new pg.Client({
  host: "127.0.0.1",
  port: 5753,
  user: "teamflow_cluster",
  password: secret,
  database: "postgres",
  connectionTimeoutMillis: 3000,
})
await client.connect()
try {
  const ownerPassword = randomBytes(32).toString("hex")
  const appPassword = randomBytes(32).toString("hex")
  const roles = await client.query(
    "SELECT rolname FROM pg_roles WHERE rolname IN ('teamflow_app', 'teamflow_migrator')",
  )
  const present = new Set(roles.rows.map((role) => role.rolname))
  await client.query(
    `${present.has("teamflow_migrator") ? "ALTER" : "CREATE"} ROLE teamflow_migrator LOGIN CREATEDB PASSWORD '${ownerPassword}'`,
  )
  await client.query(
    `${present.has("teamflow_app") ? "ALTER" : "CREATE"} ROLE teamflow_app LOGIN PASSWORD '${appPassword}'`,
  )
  const database = await client.query("SELECT 1 FROM pg_database WHERE datname = 'teamflow_local'")
  if (!database.rowCount) await client.query("CREATE DATABASE teamflow_local OWNER teamflow_migrator")
  await client.query("REVOKE CONNECT ON DATABASE teamflow_local FROM PUBLIC")
  await client.query("GRANT CONNECT ON DATABASE teamflow_local TO teamflow_app")
  const owner = `postgresql://teamflow_migrator:${ownerPassword}@127.0.0.1:5753`
  const app = `postgresql://teamflow_app:${appPassword}@127.0.0.1:5753`
  await writeFile(
    settings,
    [
      `TEAMFLOW_MIGRATION_URL=${owner}/teamflow_local`,
      `TEAMFLOW_DATABASE_URL=${app}/teamflow_local`,
      `TEAMFLOW_TEST_DATABASE_ADMIN_URL=${owner}/postgres`,
      `TEAMFLOW_TEST_DATABASE_URL=${app}/teamflow_local`,
      "TEAMFLOW_API_PORT=5751",
      "",
    ].join("\n"),
    { flag: "wx", mode: 0o600 },
  )
} finally {
  await client.end()
}
