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
if (
  device("emu", "avd", "name")
    .split(/[\r\n]+/, 1)[0]
    ?.trim() !== "TeamFlow_API35"
) {
  throw new Error("This witness only runs on the dedicated TeamFlow_API35 AVD.")
}

const db = await databaseFixture()
const api = await apiFixture(db.openApp(), true)
try {
  const { admin, input } = await firstBusiness(db.owner, api.origin)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  await enroll(admin, api.origin, "clock-worker", "staff", location.id)
  await enroll(admin, api.origin, "clock-reviewer", "supervisor", location.id)
  const port = new URL(api.origin).port
  device("reverse", "tcp:5751", `tcp:${port}`)
  device("reverse", "tcp:5752", "tcp:5752")
  const child = spawn("python", ["tools/android-clock-witness.py"], {
    env: {
      ...process.env,
      TEAMFLOW_ADB: adb,
      TEAMFLOW_SERIAL: serial,
      TEAMFLOW_WITNESS_PORT: port,
      TEAMFLOW_WITNESS_BUSINESS: input.business,
      TEAMFLOW_WITNESS_PASSWORD: testPassword,
    },
    stdio: "inherit",
    windowsHide: true,
  })
  const exit = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  assert.equal(exit, 0, "Android timeclock witness failed")
  const entries = await db.owner.query("SELECT version, ended_at IS NOT NULL AS closed FROM time_entries")
  assert.deepEqual(entries.rows, [
    { version: 2, closed: true },
    { version: 2, closed: true },
  ])
  const observations = await db.owner.query(
    "SELECT operation_id, kind, depends_on, discrepancy FROM time_observations ORDER BY received_at",
  )
  assert.equal(observations.rowCount, 2)
  assert.equal(observations.rows[0].kind, "clock_in")
  assert.equal(observations.rows[1].depends_on, observations.rows[0].operation_id)
  assert.equal(observations.rows[1].discrepancy, "offline")
  const decisions = await db.owner.query(
    "SELECT resolution, reason, count(DISTINCT interval_id)::int AS intervals, count(*)::int AS punches FROM time_observation_resolutions GROUP BY resolution,reason",
  )
  assert.deepEqual(decisions.rows, [
    { resolution: "accepted", reason: "Synthetic observation checked", intervals: 1, punches: 2 },
  ])
  console.log(JSON.stringify({ event: "android.clock_witness", closed: 2, observations: 2, decisions: 1 }))
} finally {
  for (const port of [5751, 5752]) {
    try {
      device("reverse", "--remove", `tcp:${port}`)
    } catch {
      /* Offline witness or transport loss may already have removed it. */
    }
  }
  await api.close()
  await db.owner.end()
  await db.close()
}
