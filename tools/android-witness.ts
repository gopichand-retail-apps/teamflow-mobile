import { execFileSync, spawn } from "node:child_process"
import { join } from "node:path"
import { inTransaction } from "../server/db.ts"
import { issueBootstrap } from "../server/identity.ts"
import { migrate } from "../server/migrate.ts"
import { apiFixture, databaseFixture, testPassword } from "../tests/fixture.ts"
import { zonedEditValue } from "../src/domain/time.ts"

const serial = process.argv[2]
const sdk = process.env.ANDROID_HOME
if (!sdk || !serial?.match(/^emulator-\d+$/))
  throw new Error("Specify the dedicated TeamFlow_API35 emulator and ANDROID_HOME.")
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
const api = await apiFixture(db.openApp())

try {
  await migrate(db.owner)
  const setupCode = await inTransaction(db.owner, issueBootstrap)
  const zone = "America/Chicago"
  const now = Date.now()
  const start = `${zonedEditValue(new Date(now + 86_400_000).toISOString(), zone).local.slice(0, 10)}T22:00`
  const end = `${zonedEditValue(new Date(now + 172_800_000).toISOString(), zone).local.slice(0, 10)}T06:00`
  const port = new URL(api.origin).port
  device("reverse", "tcp:5751", `tcp:${port}`)
  device("reverse", "tcp:5752", "tcp:5752")
  const child = spawn("python", ["tools/android-witness.py"], {
    env: {
      ...process.env,
      TEAMFLOW_ADB: adb,
      TEAMFLOW_SERIAL: serial,
      TEAMFLOW_WITNESS_PORT: port,
      TEAMFLOW_WITNESS_BUSINESS: "fixture-north",
      TEAMFLOW_WITNESS_SETUP_CODE: setupCode,
      TEAMFLOW_WITNESS_PASSWORD: testPassword,
      TEAMFLOW_WITNESS_START: start,
      TEAMFLOW_WITNESS_END: end,
    },
    stdio: "inherit",
    windowsHide: true,
  })
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  if (code !== 0) throw new Error("Android witness failed.")
  const memberships = await db.owner.query("SELECT role FROM memberships ORDER BY role")
  if (memberships.rows.map(({ role }) => role).join(",") !== "admin,staff,supervisor") {
    throw new Error("Expected three provisioned accounts.")
  }
  const row = await db.owner.query("SELECT id, current_revision FROM shifts WHERE visible_revision IS NOT NULL")
  if (row.rowCount !== 1 || row.rows[0]?.current_revision !== 2)
    throw new Error("Expected one published revision.")
  const id = row.rows[0].id
  const audit = await db.owner.query("SELECT action FROM audit_events WHERE target_id = $1 ORDER BY revision", [
    id,
  ])
  if (audit.rows.map((item) => item.action).join(",") !== "shift.draft,shift.published") {
    throw new Error("Expected one committed publication audit.")
  }
  console.log(JSON.stringify({ event: "android.witness", shiftId: id, revision: 2, auditEvents: audit.rowCount }))
} finally {
  try {
    device("reverse", "--remove", "tcp:5751")
  } catch {
    /* The offline leg may already have removed it. */
  }
  await api.close()
  await db.owner.end()
  await db.close()
}
