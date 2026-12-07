import { execFileSync, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { inTransaction } from "../server/db.ts"
import { issueBootstrap } from "../server/identity.ts"
import { migrate } from "../server/migrate.ts"
import { reconciliationReceipt } from "../src/domain/clock.ts"
import { sessionResult, shift } from "../src/domain/contracts.ts"
import { task, taskConflict, taskReceipt } from "../src/domain/tasks.ts"
import { zonedEditValue } from "../src/domain/time.ts"
import { timesheet } from "../src/domain/timesheets.ts"
import { apiFixture, client, databaseFixture, decode, testPassword } from "../tests/fixture.ts"
import { accept, approval, devicePair, hour } from "../tests/offline-fixture.ts"

/**
 * Captures the README screens with fictional people on the dedicated TeamFlow_API35 emulator.
 * Seeds one fictional business through the real HTTP API in a disposable database, then lets
 * tools/android-screens.py drive the unmodified development build. Nothing here touches app code.
 */
const serial = process.argv[2]
const sdk = process.env.ANDROID_HOME
if (!sdk || !serial?.match(/^emulator-\d+$/)) {
  throw new Error("Specify the dedicated TeamFlow_API35 emulator serial and ANDROID_HOME.")
}
const adb = join(sdk, "platform-tools", "adb.exe")
const device = (...args: string[]) =>
  execFileSync(adb, ["-s", serial, ...args], { encoding: "utf8", windowsHide: true })
if (
  device("emu", "avd", "name")
    .split(/[\r\n]+/, 1)[0]
    ?.trim() !== "TeamFlow_API35"
) {
  throw new Error("These captures only run on the dedicated TeamFlow_API35 AVD.")
}

const store = {
  handle: "lakeside-grocers",
  name: "Lakeside Grocers",
  place: "Lakeside Market",
  zone: "America/Chicago",
}
const people = {
  admin: { handle: "naomi-whitfield", name: "Naomi Whitfield" },
  lead: { handle: "daniel-okafor", name: "Daniel Okafor" },
  staff: { handle: "priya-raman", name: "Priya Raman" },
  coworker: { handle: "marcus-bell", name: "Marcus Bell" },
}
const taskTitle = "Reset the produce signage"
const weekStart = "2026-11-23"
const onlineHours = ["2026-11-24T15:00:00.000Z", "2026-11-24T17:00:00.000Z"] as const
const offlineHours = ["2026-11-24T19:00:00.000Z", "2026-11-24T22:00:00.000Z"] as const

const db = await databaseFixture()
const api = await apiFixture(db.openApp())
const screens = join(".local", "android-screens")

type Api = ReturnType<typeof client>
async function addPerson(
  admin: Api,
  person: { handle: string; name: string },
  role: "staff" | "supervisor",
  place: string,
) {
  const code = randomUUID()
  const invite = await admin.send("/v1/admin/enrollment-codes", { code, role, locationId: place })
  if (invite.status !== 200) throw new Error(`Enrollment code refused: ${JSON.stringify(invite.body)}`)
  const joined = decode(
    sessionResult,
    await client(api.origin).send("/v1/auth/enroll", { code, ...person, password: testPassword }),
  )
  const member = client(api.origin, joined.token)
  return { api: member, id: (await member.me()).member.id }
}

async function signIn(handle: string) {
  const reply = await client(api.origin).send("/v1/auth/sign-in", {
    business: store.handle,
    handle,
    password: testPassword,
  })
  return client(api.origin, decode(sessionResult, reply).token)
}

try {
  await migrate(db.owner)
  const setupCode = await inTransaction(db.owner, issueBootstrap)
  const opened = decode(
    sessionResult,
    await client(api.origin).send("/v1/auth/bootstrap", {
      code: setupCode,
      business: store.handle,
      businessName: store.name,
      name: people.admin.name,
      handle: people.admin.handle,
      password: testPassword,
      location: { name: store.place, zone: store.zone },
    }),
  )
  const admin = client(api.origin, opened.token)
  const place = (await admin.me()).locations[0]
  if (!place) throw new Error("The business has no first location.")
  const lead = await addPerson(admin, people.lead, "supervisor", place.id)
  const staff = await addPerson(admin, people.staff, "staff", place.id)
  const coworker = await addPerson(admin, people.coworker, "staff", place.id)

  // A published shift that covers the capture hour: it started within the last hour and runs eight hours.
  const topOfHour = Math.floor(Date.now() / hour) * hour
  const first = zonedEditValue(new Date(topOfHour - hour).toISOString(), place.zone)
  const last = zonedEditValue(new Date(topOfHour + 7 * hour).toISOString(), place.zone)
  const draft = decode(
    shift,
    await lead.api.send("/v1/shifts", {
      locationId: place.id,
      employeeId: staff.id,
      startLocal: first.local,
      startOffset: first.offset,
      endLocal: last.local,
      endOffset: last.offset,
    }),
  )
  decode(shift, await lead.api.send(`/v1/shifts/${draft.id}/publish`, { expectedRevision: 1 }))

  // The task the supervisor assigns. The flow that reassigns it runs later, from the driver's handoff.
  const dueAt = new Date(Math.ceil((Date.now() + 26 * hour) / (30 * 60_000)) * 30 * 60_000).toISOString()
  const assigned = decode(
    task,
    await lead.api.send("/v1/tasks", {
      title: taskTitle,
      details: "Swap in the holiday price cards before the evening rush.",
      priority: "high",
      dueAt,
      locationId: place.id,
      assigneeId: staff.id,
    }),
  )

  // One approved week: 2 online hours the server recorded plus 3 offline hours a supervisor accepted.
  // It is seeded at a handoff, after the staff screens, so the staff Today screen shows only today's punches.
  let approvedTotalMs = 0
  const payrollWeek = async () => {
    await db.owner.query(
      `INSERT INTO time_entries (business_id,id,employee_id,location_id,zone,exception_reason,version,
        started_at,start_captured_at,start_operation_id,ended_at,end_captured_at,end_operation_id)
        VALUES ((SELECT business_id FROM memberships WHERE id = $1),$2,$1,$3,$4,$5,2,$6,$6,$7,$8,$8,$9)`,
      [
        staff.id,
        randomUUID(),
        place.id,
        place.zone,
        "Early receiving delivery before the scheduled shift",
        onlineHours[0],
        randomUUID(),
        onlineHours[1],
        randomUUID(),
      ],
    )
    const pair = await devicePair(staff.api, place.id, ...offlineHours)
    decode(reconciliationReceipt, await lead.api.send(pair.path, accept))
    const submitted = decode(
      timesheet,
      await staff.api.send("/v1/timesheets", { locationId: place.id, weekStart, expectedRevision: 0 }),
    )
    const approved = decode(
      timesheet,
      await lead.api.send(`/v1/timesheets/${submitted.id}/review`, { ...approval, expectedRevision: 1 }),
    )
    if (approved.state !== "approved" || approved.totalMs !== 5 * hour) {
      throw new Error(`Expected five approved hours, saw ${approved.totalMs} ms.`)
    }
    approvedTotalMs = approved.totalMs
  }

  async function taskFlow() {
    const staffSession = await signIn(people.staff.handle)
    const leadSession = await signIn(people.lead.handle)
    const path = `/v1/tasks/${assigned.id}/transitions`
    decode(taskReceipt, await staffSession.send(path, { action: "start", expectedRevision: 1 }))
    decode(
      taskReceipt,
      await leadSession.send(path, {
        action: "reassign",
        expectedRevision: 2,
        assigneeId: coworker.id,
        reason: "Coverage moved to the closing shift",
      }),
    )
    const report = decode(
      taskReceipt,
      await staffSession.send(path, {
        action: "complete",
        expectedRevision: 2,
        capturedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
        note: "Hung the holiday cards before the move",
      }),
    )
    if (report.outcome !== "review") throw new Error("Expected the late completion to wait for review.")
    decode(
      taskConflict,
      await leadSession.send(`/v1/task-conflicts/${report.conflict.id}/review`, {
        reason: "Confirmed the report and kept the reassignment",
      }),
    )
  }

  device("reverse", "tcp:5751", `tcp:${new URL(api.origin).port}`)
  device("reverse", "tcp:5752", "tcp:5752")
  const child = spawn("python", ["tools/android-screens.py"], {
    env: {
      ...process.env,
      TEAMFLOW_ADB: adb,
      TEAMFLOW_SERIAL: serial,
      TEAMFLOW_WITNESS_PORT: new URL(api.origin).port,
      TEAMFLOW_SCREENS_DIR: screens,
      TEAMFLOW_BUSINESS: store.handle,
      TEAMFLOW_PASSWORD: testPassword,
      TEAMFLOW_STAFF_HANDLE: people.staff.handle,
      TEAMFLOW_STAFF_NAME: people.staff.name,
      TEAMFLOW_LEAD_HANDLE: people.lead.handle,
      TEAMFLOW_LEAD_NAME: people.lead.name,
      TEAMFLOW_ADMIN_HANDLE: people.admin.handle,
      TEAMFLOW_ADMIN_NAME: people.admin.name,
      TEAMFLOW_TASK_TITLE: taskTitle,
      TEAMFLOW_WEEK_FILE: `teamflow-${weekStart}-r1.csv`,
    },
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
  })
  // The driver pauses at each handoff; the server-side change happens here, then the driver resumes.
  const handoffs: Record<string, () => Promise<void>> = {
    "HANDOFF task-flow": taskFlow,
    "HANDOFF payroll-week": payrollWeek,
  }
  createInterface({ input: child.stdout }).on("line", (line) => {
    console.log(line)
    const handoff = handoffs[line]
    if (!handoff) return
    handoff().then(
      () => child.stdin.write("go\n"),
      (error: unknown) => {
        console.error(error)
        child.kill()
      },
    )
  })
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  if (code !== 0) throw new Error("Screen capture failed.")

  // Independent read of the business state the screens show, through the owner connection.
  const stored = await db.owner.query<{ elapsed: string }>(
    `SELECT sum(extract(epoch FROM (ended_at - started_at)) * 1000)::bigint AS elapsed
       FROM time_entries WHERE employee_id = $1 AND started_at < '2026-11-30'`,
    [staff.id],
  )
  console.log(
    JSON.stringify({
      event: "android.screens",
      approvedWeek: weekStart,
      storedElapsedMs: Number(stored.rows[0]?.elapsed),
      approvedTotalMs,
      screens,
    }),
  )
} finally {
  try {
    device("reverse", "--remove", "tcp:5751")
  } catch {
    /* The driver may already have removed it. */
  }
  await api.close()
  await db.owner.end()
  await db.close()
}
