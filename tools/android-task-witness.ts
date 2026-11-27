import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { join } from "node:path"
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
  await enroll(admin, api.origin, "task-first", "staff", location.id)
  const next = await enroll(admin, api.origin, "task-second", "staff", location.id)
  const lead = await enroll(admin, api.origin, "task-lead", "supervisor", location.id)
  const nextMember = await next.member.me()
  const port = new URL(api.origin).port
  device("reverse", "tcp:5751", `tcp:${port}`)
  device("reverse", "tcp:5752", "tcp:5752")
  const child = spawn("python", ["tools/android-task-witness.py"], {
    env: {
      ...process.env,
      TEAMFLOW_ADB: adb,
      TEAMFLOW_SERIAL: serial,
      TEAMFLOW_WITNESS_PORT: port,
      TEAMFLOW_WITNESS_BUSINESS: input.business,
      TEAMFLOW_WITNESS_PASSWORD: testPassword,
      TEAMFLOW_WITNESS_LEAD: lead.token,
      TEAMFLOW_WITNESS_NEXT: nextMember.member.id,
    },
    stdio: "inherit",
    windowsHide: true,
  })
  const status = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  assert.equal(status, 0, "Android task witness failed")
  const { rows } = await database.owner.query(
    `SELECT t.state,t.version,m.handle,c.note,r.reason,
      (SELECT count(*)::int FROM task_versions) AS versions,
      (SELECT count(*)::int FROM audit_events WHERE action LIKE 'task.%') AS audits
      FROM tasks t
      JOIN memberships m ON (m.business_id,m.id)=(t.business_id,t.assignee_id)
      JOIN task_conflicts c ON (c.business_id,c.task_id)=(t.business_id,t.id)
      JOIN task_conflict_reviews r ON (r.business_id,r.conflict_id)=(c.business_id,c.id)`,
  )
  assert.deepEqual(rows, [
    {
      state: "assigned",
      version: 3,
      handle: "task-second",
      note: "Counted the display offline",
      reason: "Confirmed the report and retained reassignment",
      versions: 3,
      audits: 5,
    },
  ])
  console.log(JSON.stringify({ event: "android.task_witness", ...rows[0] }))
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
