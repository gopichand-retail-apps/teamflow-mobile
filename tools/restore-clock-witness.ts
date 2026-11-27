import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { databaseUrl, openDatabase } from "../server/db.ts"
import { clockReceipt, clockSnapshot } from "../src/domain/clock.ts"
import { apiFixture, client, databaseFixture, decode, enroll, firstBusiness } from "../tests/fixture.ts"

const runtime = realpathSync(fileURLToPath(new URL("../.local/", import.meta.url)))
const cluster = realpathSync(join(runtime, "postgres"))
assert.equal(dirname(cluster), runtime)
const pgBin = process.argv[2]
if (!pgBin) throw new Error("Provide the TeamFlow PostgreSQL bin directory.")
const pgCtl = realpathSync(join(pgBin, "pg_ctl.exe"))
const admin = new URL(databaseUrl(process.env.TEAMFLOW_TEST_DATABASE_ADMIN_URL, "admin"))
assert.equal(admin.port, "5753")
const local = openDatabase(databaseUrl(process.env.TEAMFLOW_MIGRATION_URL, "local"))
try {
  const result = await local.query("SELECT count(*)::int AS count FROM businesses")
  assert.equal(result.rows[0]?.count, 0, "Use only the empty dedicated TeamFlow QA cluster")
} finally {
  await local.end()
}

const probe = fileURLToPath(new URL("./probe-port.mjs", import.meta.url))
execFileSync(process.execPath, [probe, "5754"], { stdio: "inherit", timeout: 5000 })
const status = execFileSync(pgCtl, ["-D", cluster, "status"], { encoding: "utf8", windowsHide: true })
assert.match(status, /127\.0\.0\.1.*5753/)

const control = (data: string, args: string[]) =>
  execFileSync(pgCtl, ["-D", data, ...args, "-w", "-t", "15"], {
    stdio: "ignore",
    windowsHide: true,
    timeout: 25000,
  })
const start = (data: string, port: number) =>
  control(data, ["start", "-o", `-h 127.0.0.1 -p ${port}`, "-l", join(data, "witness.log")])
const stop = (data: string) => control(data, ["stop", "-m", "fast"])

const fixture = await databaseFixture()
const work = mkdtempSync(join(runtime, "restore-witness-"))
const restored = join(work, "postgres")
try {
  const expected = await writeFixture()
  const startedAt = performance.now()
  stop(cluster)
  try {
    cpSync(cluster, restored, { recursive: true, errorOnExist: true, force: false })
  } finally {
    start(cluster, 5753)
  }

  start(restored, 5754)
  try {
    await checkRestored(expected)
    console.log(
      JSON.stringify({
        event: "postgres.restore_clock",
        recoveredEntries: 1,
        recoveredObservations: 1,
        verifiedReceipt: true,
        elapsedMs: Math.round(performance.now() - startedAt),
      }),
    )
  } finally {
    stop(restored)
  }
} finally {
  await fixture.close()
  const resolved = realpathSync(work)
  assert.equal(dirname(resolved), runtime)
  assert.match(basename(resolved), /^restore-witness-/)
  rmSync(resolved, { recursive: true, force: false })
}

async function writeFixture() {
  const api = await apiFixture(fixture.openApp())
  try {
    const { admin } = await firstBusiness(fixture.owner, api.origin)
    const location = (await admin.me()).locations[0]
    assert.ok(location)
    const { member, token } = await enroll(admin, api.origin, "restore-staff", "staff", location.id)
    const payload = { locationId: location.id, capturedAt: new Date().toISOString(), reason: "Backup witness" }
    const key = randomUUID()
    const punch = decode(clockReceipt, await member.send("/v1/time-entries/clock-in", payload, key))
    const observation = { locationId: location.id, kind: "clock_in", capturedAt: new Date().toISOString() }
    decode(clockReceipt, await member.send("/v1/observations", observation))
    const snapshot = decode(clockSnapshot, await member.send("/v1/clock"))
    const name = (await fixture.owner.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name
    assert.ok(name)
    return { name, token, key, payload, punch, snapshot }
  } finally {
    await api.close()
    await fixture.owner.end()
  }
}

async function checkRestored(expected: Awaited<ReturnType<typeof writeFixture>>) {
  const app = new URL(databaseUrl(process.env.TEAMFLOW_TEST_DATABASE_URL, "local"))
  app.port = "5754"
  app.pathname = expected.name
  const api = await apiFixture(openDatabase(databaseUrl(app.toString(), "test")))
  const owner = new URL(admin)
  owner.port = app.port
  owner.pathname = expected.name
  const reader = openDatabase(databaseUrl(owner.toString(), "test"))
  try {
    const staff = client(api.origin, expected.token)
    assert.deepEqual(decode(clockSnapshot, await staff.send("/v1/clock")), expected.snapshot)
    assert.deepEqual(
      decode(
        clockReceipt,
        await staff.send(
          "/v1/observations",
          {
            ...expected.payload,
            kind: "clock_in",
          },
          expected.key,
        ),
      ),
      expected.punch,
    )
    const audit = await reader.query(
      "SELECT action FROM audit_events WHERE action LIKE 'clock.%' ORDER BY occurred_at",
    )
    assert.deepEqual(audit.rows, [{ action: "clock.clock_in" }, { action: "clock.observation" }])
  } finally {
    await api.close()
    await reader.end()
  }
}
