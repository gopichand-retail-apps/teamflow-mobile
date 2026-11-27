import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { lastClosedWeek, weekWindow } from "../src/domain/timesheets.ts"
import { apiFixture, databaseFixture, enroll, firstBusiness, testPassword } from "../tests/fixture.ts"

const serial = process.argv[2]
const sdk = process.env.ANDROID_HOME
if (!sdk || !serial?.match(/^emulator-\d+$/)) throw new Error("Specify the TeamFlow emulator and ANDROID_HOME.")
const adb = join(sdk, "platform-tools", "adb.exe")
const device = (...args: string[]) =>
  execFileSync(adb, ["-s", serial, ...args], { encoding: "utf8", windowsHide: true })
assert.equal(
  device("emu", "avd", "name")
    .split(/[\r\n]+/, 1)[0]
    ?.trim(),
  "TeamFlow_API35",
)
const database = await databaseFixture()
const api = await apiFixture(database.openApp(), true)
try {
  const { admin, input } = await firstBusiness(database.owner, api.origin)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const staff = await enroll(admin, api.origin, "period-worker", "staff", location.id)
  await enroll(admin, api.origin, "period-lead", "supervisor", location.id)
  const me = await staff.member.me()
  const weekStart = lastClosedWeek(location.zone)
  const { from } = weekWindow(weekStart, location.zone)
  const startsAt = new Date(Date.parse(from) + 44 * 3600000).toISOString()
  const endsAt = new Date(Date.parse(startsAt) + 8 * 3600000).toISOString()
  await database.owner.query(
    `INSERT INTO time_entries (business_id,id,employee_id,location_id,zone,exception_reason,version,
      started_at,start_captured_at,start_operation_id,ended_at,end_captured_at,end_operation_id)
      VALUES ($1,$2,$3,$4,$5,'Synthetic closed interval for Android QA',2,$6,$6,$7,$8,$8,$9)`,
    [
      me.business.id,
      randomUUID(),
      me.member.id,
      location.id,
      location.zone,
      startsAt,
      randomUUID(),
      endsAt,
      randomUUID(),
    ],
  )
  const port = new URL(api.origin).port
  device("reverse", "tcp:5751", `tcp:${port}`)
  device("reverse", "tcp:5752", "tcp:5752")
  const child = spawn("python", ["tools/android-timesheet-witness.py"], {
    env: {
      ...process.env,
      TEAMFLOW_ADB: adb,
      TEAMFLOW_SERIAL: serial,
      TEAMFLOW_WITNESS_PORT: port,
      TEAMFLOW_WITNESS_BUSINESS: input.business,
      TEAMFLOW_WITNESS_PASSWORD: testPassword,
      TEAMFLOW_WITNESS_WEEK: weekStart,
    },
    stdio: "inherit",
    windowsHide: true,
  })
  const status = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  assert.equal(status, 0, "Android timesheet witness failed")
  const { rows } = await database.owner.query(
    "SELECT action,revision FROM audit_events WHERE action LIKE 'timesheet.%' ORDER BY occurred_at",
  )
  assert.deepEqual(rows, [
    { action: "timesheet.submitted", revision: 1 },
    { action: "timesheet.approved", revision: 1 },
    { action: "timesheet.exported", revision: 1 },
  ])
  console.log(
    JSON.stringify({ event: "android.timesheet_witness", weekStart, elapsedHours: 8, auditEvents: rows.length }),
  )
} finally {
  try {
    device("reverse", "--remove", "tcp:5751")
  } catch {
    /* The dedicated mapping may already be gone. */
  }
  await api.close()
  await database.owner.end()
  await database.close()
}
