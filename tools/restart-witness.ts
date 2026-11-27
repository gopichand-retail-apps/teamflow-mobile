import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { realpathSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { databaseUrl } from "../server/db.ts"
import { shift } from "../src/domain/contracts.ts"
import { apiFixture, client, databaseFixture, decode, enroll, firstBusiness } from "../tests/fixture.ts"

const cluster = realpathSync(fileURLToPath(new URL("../.local/postgres", import.meta.url)))
const log = join(cluster, "..", "postgres.log")
const pgBin = process.argv[2]
if (!pgBin) throw new Error("Provide the TeamFlow PostgreSQL bin directory.")
const pgCtl = realpathSync(join(pgBin, "pg_ctl.exe"))
const serverUrl = new URL(databaseUrl(process.env.TEAMFLOW_TEST_DATABASE_ADMIN_URL, "admin"))
assert.equal(serverUrl.port, "5753")

const control = (...args: string[]) =>
  execFileSync(pgCtl, ["-D", cluster, ...args], { windowsHide: true, encoding: "utf8", timeout: 25000 })
const initial = control("status")
assert.match(initial, /127\.0\.0\.1.*5753/)
const firstPid = /PID: (\d+)/.exec(initial)?.[1]
assert.ok(firstPid)

const db = await databaseFixture()
try {
  const before = await publish()
  // The restarted Windows server inherits the parent handles. Do not pipe its console output.
  execFileSync(
    pgCtl,
    ["-D", cluster, "restart", "-m", "fast", "-o", "-h 127.0.0.1 -p 5753", "-l", log, "-w", "-t", "15"],
    { windowsHide: true, stdio: "ignore", timeout: 25000 },
  )
  const secondPid = /PID: (\d+)/.exec(control("status"))?.[1]
  assert.ok(secondPid)
  assert.notEqual(secondPid, firstPid)
  const api = await apiFixture(db.openApp())
  const owner = db.openOwner()
  try {
    assert.deepEqual(await client(api.origin, before.token).shift(before.shift.id), before.shift)
    const events = await owner.query("SELECT action FROM audit_events WHERE target_id = $1 ORDER BY revision", [
      before.shift.id,
    ])
    assert.deepEqual(events.rows, [{ action: "shift.draft" }, { action: "shift.published" }])
    console.log(
      JSON.stringify({
        event: "postgres.restart_witness",
        firstPid,
        secondPid,
        shiftId: before.shift.id,
        revision: before.shift.revision,
        auditEvents: events.rowCount,
      }),
    )
  } finally {
    await api.close()
    await owner.end()
  }
} finally {
  await db.close()
}

async function publish() {
  const api = await apiFixture(db.openApp())
  try {
    const { admin } = await firstBusiness(db.owner, api.origin)
    const location = (await admin.me()).locations[0]
    assert.ok(location)
    const staff = await enroll(admin, api.origin, "restart-staff", "staff", location.id)
    const boss = await enroll(admin, api.origin, "restart-lead", "supervisor", location.id)
    const draft = decode(
      shift,
      await boss.member.send("/v1/shifts", {
        startLocal: "2026-11-24T22:00",
        endLocal: "2026-11-25T06:00",
        locationId: location.id,
        employeeId: (await staff.member.me()).member.id,
      }),
    )
    const published = decode(
      shift,
      await boss.member.send(`/v1/shifts/${draft.id}/publish`, { expectedRevision: 1 }),
    )
    assert.deepEqual(await staff.member.shift(draft.id), published)
    return { token: staff.token, shift: published }
  } finally {
    await api.close()
    await db.owner.end()
  }
}
