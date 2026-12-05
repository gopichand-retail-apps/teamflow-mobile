import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import test, { after } from "node:test"
import { type Check, checkDatabase, poolingHazards } from "../server/database-check.ts"
import { schemaVersion } from "../server/migrate.ts"
import { migrate } from "../server/migrate.ts"
import { releaseDatabaseSettings } from "../server/release-config.ts"
import { databaseFixture } from "./fixture.ts"

const failed = (checks: Check[]) => checks.filter((check) => !check.ok).map((check) => check.name)
const serverSources = () =>
  readdirSync(new URL("../server/", import.meta.url))
    .filter((file) => file.endsWith(".ts") && file !== "database-check.ts")
    .map((file) => ({
      path: `server/${file}`,
      text: readFileSync(new URL(`../server/${file}`, import.meta.url), "utf8"),
    }))

const fixture = await databaseFixture()
await migrate(fixture.owner)
after(async () => {
  await fixture.owner.end()
  await fixture.close()
})

/**
 * Invariant: a service qualifies for TeamFlow only if its runtime login is unprivileged, row security is on where
 * policies exist, and nothing that scopes a request survives the transaction on a shared server connection.
 * Challenge: the owner login standing in for the runtime login, a wrong schema version, an unencrypted connection and
 * code written to need a session of its own. Oracle: the catalog, read independently by each assertion.
 */
test("TF8 the runtime login of the local cluster qualifies, and every check can fail", async () => {
  const app = fixture.openApp()
  try {
    const checks = await checkDatabase(app, { tls: false, schemaVersion })
    assert.deepEqual(failed(checks), [], JSON.stringify(checks.filter((check) => !check.ok)))
    assert.deepEqual(
      checks.map((check) => check.name),
      [
        "version",
        "runtime role",
        "table grants",
        "row security",
        "scope ends with the transaction",
        "timeouts end with the transaction",
        "advisory locks end with the transaction",
        "btree_gist and exclusions",
        "schema version",
        "no session state left",
      ],
    )

    // The wrong login, as when an administrator login is put in the runtime setting.
    const owner = await checkDatabase(fixture.owner, { tls: false, schemaVersion })
    assert.ok(failed(owner).includes("runtime role"))
    assert.match(owner.find((check) => check.name === "runtime role")?.detail ?? "", /teamflow_migrator/)
    assert.match(owner.find((check) => check.name === "runtime role")?.detail ?? "", /owns \d+ tables/)

    // A schema one version behind, and a connection that is not encrypted where encryption is required.
    assert.deepEqual(failed(await checkDatabase(app, { tls: false, schemaVersion: schemaVersion - 1 })), [
      "schema version",
    ])
    assert.deepEqual(failed(await checkDatabase(app, { tls: true, schemaVersion })), ["transport"])

    // The checks leave the connection clean: the same pool passes again and holds no transaction.
    assert.deepEqual(failed(await checkDatabase(app, { tls: false, schemaVersion })), [])
    assert.equal(app.idleCount, app.totalCount)
  } finally {
    await app.end()
  }
})

test("TF8 server code needs no session of its own, and the scan names what would", () => {
  const clean = poolingHazards(serverSources())
  assert.equal(clean.ok, true, clean.detail)

  const allowed = [
    "UPDATE sessions SET expires_at = now() WHERE digest = $1",
    "SET LOCAL statement_timeout = '4s'; SET LOCAL lock_timeout = '2500ms'",
    "SELECT pg_advisory_xact_lock(424658204)",
    "SELECT set_config('teamflow.business', $1, true)",
    "ON CONFLICT (a) DO UPDATE SET b = excluded.b",
  ]
  assert.equal(poolingHazards([{ path: "server/ok.ts", text: allowed.join("\n") }]).ok, true)

  const unsafe = [
    ['await tx.query("SET statement_timeout = 4000")', "session-level SET"],
    ['await tx.query("SET SESSION lock_timeout TO 5")', "session-level SET"],
    ["await tx.query(`SELECT set_config('teamflow.business', $1, false)`)", "session-level set_config"],
    ['await tx.query("SELECT pg_advisory_lock(1)")', "session advisory lock"],
    ['await tx.query("SELECT pg_try_advisory_lock(1)")', "session advisory lock"],
    ['await tx.query("LISTEN changes")', "LISTEN, NOTIFY"],
    ['await tx.query("PREPARE plan AS SELECT 1")', "LISTEN, NOTIFY"],
    ['await tx.query("CREATE TEMP TABLE scratch (id int)")', "temporary table"],
    ['await tx.query("DECLARE c CURSOR WITH HOLD FOR SELECT 1")', "cursor that outlives"],
    ['await tx.query("SET ROLE reporting")', "SET ROLE"],
  ] as const
  for (const [text, label] of unsafe) {
    const result = poolingHazards([{ path: "server/bad.ts", text }])
    assert.equal(result.ok, false, text)
    assert.ok(result.detail.includes(label), `${text} -> ${result.detail}`)
    assert.ok(result.detail.includes("server/bad.ts:1"))
  }
})

test("TF8 a release database login sends no startup settings that a pooler would refuse", () => {
  const host = "ep-quiet-name-123456-pooler.us-east-2.aws.neon.tech"
  const env = {
    TEAMFLOW_RELEASE_PROFILE: "production",
    TEAMFLOW_RELEASE_DB_HOST: host,
    TEAMFLOW_RELEASE_DATABASE_URL: `postgresql://teamflow_app:placeholder@${host}:5432/teamflow_production`,
    TEAMFLOW_RELEASE_MIGRATION_URL: `postgresql://teamflow_migrator:placeholder@${host}:5432/teamflow_production`,
  }
  for (const purpose of ["runtime", "migration"] as const) {
    assert.deepEqual(Object.keys(releaseDatabaseSettings(env, purpose)).sort(), ["connectionString", "ssl"])
  }
  assert.deepEqual(releaseDatabaseSettings(env, "runtime").ssl, { rejectUnauthorized: true })

  // A connection string copied from the provider console carries query options this setting refuses by design.
  const copied = `${env.TEAMFLOW_RELEASE_DATABASE_URL}?sslmode=require&channel_binding=require`
  assert.throws(
    () => releaseDatabaseSettings({ ...env, TEAMFLOW_RELEASE_DATABASE_URL: copied }, "runtime"),
    /approved host/,
  )
  const noPort = `postgresql://teamflow_app:placeholder@${host}/teamflow_production`
  assert.throws(
    () => releaseDatabaseSettings({ ...env, TEAMFLOW_RELEASE_DATABASE_URL: noPort }, "runtime"),
    /approved host/,
  )
})
