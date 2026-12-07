import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { createServer, type RequestListener } from "node:http"
import { createServer as createSecureServer } from "node:https"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { openReleaseDatabase } from "../server/db.ts"
import { teamflowServer } from "../server/http.ts"
import { releaseHttpSettings, releaseProfile } from "../server/release-config.ts"
import { shift } from "../src/domain/contracts.ts"
import { zonedEditValue } from "../src/domain/time.ts"
import { apiFixture, databaseFixture, decode, enroll, firstBusiness, testPassword } from "../tests/fixture.ts"

const serial = process.argv[2]
const staffOnly = process.argv[3] === "staff"
const rehearsal = process.env.TEAMFLOW_WITNESS_RELEASE === "1"
const sdk = process.env.ANDROID_HOME
if (!sdk || !serial?.match(/^emulator-\d+$/)) throw new Error("Specify the TeamFlow emulator and ANDROID_HOME.")
const adb = join(sdk, "platform-tools", "adb.exe")
const device = (...args: string[]) =>
  execFileSync(adb, ["-s", serial, ...args], { encoding: "utf8", windowsHide: true })
assert.equal(
  device("emu", "avd", "name")
    .split(/[\r\n]+/, 1)[0]
    ?.trim(),
  rehearsal ? "TeamFlow_V7_16K" : "TeamFlow_API35",
)

const release = rehearsal ? releaseHttpSettings(process.env) : undefined
if (release) {
  assert.equal(releaseProfile(process.env), "rehearsal")
  assert.equal(release.origin.hostname, "127.0.0.1")
  assert.equal(device("shell", "getconf", "PAGE_SIZE").trim(), "16384")
}
const db = release
  ? {
      owner: openReleaseDatabase(process.env, "migration"),
      openApp: () => openReleaseDatabase(process.env, "runtime"),
      close: async () => undefined,
    }
  : await databaseFixture()
let api = release ? await releaseFixture(release) : await apiFixture(db.openApp())
let offline = false
let interruptLogout = false
let allowTaskReplay = false
const createKeys: string[] = []
const relay = release ? createSecureServer(release.tls) : createServer()
const controlServer = release ? createServer() : relay
function handleRequest(acceptControls: boolean): RequestListener {
  return async (request, response) => {
    const path = request.url ?? ""
    try {
      if (path.startsWith("/witness/") && !acceptControls) {
        response.writeHead(404).end()
        return
      }
      if (request.method === "POST" && ["/witness/offline", "/witness/online"].includes(path)) {
        offline = path.endsWith("/offline")
        response.end()
        return
      }
      if (request.method === "POST" && path === "/witness/interrupt-logout") {
        interruptLogout = true
        response.end()
        return
      }
      if (request.method === "POST" && path === "/witness/resume-logout") {
        interruptLogout = false
        response.end()
        return
      }
      if (request.method === "POST" && path === "/witness/expire-staff") {
        await db.owner.query(
          "UPDATE sessions SET expires_at = now() - interval '1 second' WHERE member_id IN (SELECT id FROM memberships WHERE handle='handover-first')",
        )
        response.end()
        return
      }
      if (release && request.method === "POST" && path === "/witness/restart") {
        await api.close()
        api = await releaseFixture(release)
        response.end()
        return
      }
      if (release && request.method === "POST" && path === "/witness/resume-task-create") {
        allowTaskReplay = true
        response.end()
        return
      }
      if (release && request.method === "POST" && path === "/witness/check-original-task") {
        const { rows } = await db.owner.query(`
        SELECT (SELECT count(*)::int FROM tasks) AS tasks,
               (SELECT count(*)::int FROM task_versions) AS versions,
               (SELECT count(*)::int FROM audit_events WHERE action='task.assigned') AS audits`)
        assert.deepEqual(rows, [{ tasks: 1, versions: 1, audits: 1 }])
        response.end()
        return
      }
      if (offline && /^\/v1\/(clock|observations|time-entries|tasks\/)/.test(path)) {
        response.destroy()
        return
      }
      assert.ok(path.startsWith("/") && !path.startsWith("//"))
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk)
      const body = chunks.length ? Buffer.concat(chunks) : undefined
      const upstream = await fetch(`${api.origin}${path}`, {
        method: request.method,
        headers: {
          ...(body ? { "Content-Type": "application/json" } : {}),
          Authorization: request.headers.authorization ?? "",
          "Idempotency-Key": String(request.headers["idempotency-key"] ?? ""),
        },
        body,
        signal: AbortSignal.timeout(8000),
      })
      const result = await upstream.text()
      if (path === "/v1/auth/logout" && interruptLogout) {
        response.destroy()
        return
      }
      if (path === "/v1/tasks" && request.method === "POST" && upstream.ok) {
        createKeys.push(String(request.headers["idempotency-key"]))
        if (createKeys.length === 1 || (release && !allowTaskReplay && createKeys.at(-1) === createKeys[0])) {
          response.destroy()
          return
        }
      }
      response.writeHead(upstream.status, { "Content-Type": "application/json" })
      response.end(result)
    } catch (error) {
      console.error("Witness relay failed", error instanceof Error ? error.message : "Unknown error")
      response.destroy()
    }
  }
}
relay.on("request", handleRequest(!release))
if (release) {
  const handleControl = handleRequest(true)
  controlServer.on("request", (request, response) => {
    if (request.method !== "POST" || !request.url?.startsWith("/witness/")) {
      response.writeHead(404).end()
      return
    }
    handleControl(request, response)
  })
}

try {
  if (release) {
    const fresh = await db.owner.query("SELECT to_regclass('public.businesses') AS present")
    assert.equal(fresh.rows[0]?.present, null, "The release witness requires a fresh disposable database.")
  }
  const { admin, input } = await firstBusiness(db.owner, api.origin)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const staff = await enroll(admin, api.origin, "handover-first", "staff", location.id)
  const second = await enroll(admin, api.origin, "handover-second", "staff", location.id)
  const lead = await enroll(admin, api.origin, "handover-lead", "supervisor", location.id)
  if (release) {
    const start = Date.now() + 60 * 60 * 1000
    const draft = decode(
      shift,
      await lead.member.send("/v1/shifts", {
        employeeId: (await staff.member.me()).member.id,
        locationId: location.id,
        startLocal: zonedEditValue(new Date(start).toISOString(), location.zone).local,
        endLocal: zonedEditValue(new Date(start + 60 * 60 * 1000).toISOString(), location.zone).local,
      }),
    )
    const committed = decode(
      shift,
      await lead.member.send(`/v1/shifts/${draft.id}/publish`, { expectedRevision: 1 }),
    )
    assert.equal((await staff.member.shift(committed.id)).revision, 2)
    assert.equal((await second.member.send(`/v1/shifts/${committed.id}`)).status, 404)
  }
  if (staffOnly) {
    const assignee = await staff.member.me()
    const created = await lead.member.send("/v1/tasks", {
      title: "Handover checklist",
      priority: "normal",
      dueAt: "2026-12-01T20:30:00.000Z",
      locationId: location.id,
      assigneeId: assignee.member.id,
    })
    assert.equal(created.status, 200)
  }
  await new Promise<void>((resolve, reject) => {
    relay.once("error", reject)
    relay.listen(release ? 5756 : 0, "127.0.0.1", resolve)
  })
  if (release) {
    await new Promise<void>((resolve, reject) => {
      controlServer.once("error", reject)
      controlServer.listen(0, "127.0.0.1", resolve)
    })
  }
  const port = String((relay.address() as AddressInfo).port)
  if (!release) {
    device("reverse", "tcp:5751", `tcp:${port}`)
    device("reverse", "tcp:5752", "tcp:5752")
  }
  const child = spawn("python", ["tools/android-handover-witness.py"], {
    env: {
      ...process.env,
      TEAMFLOW_ADB: adb,
      TEAMFLOW_SERIAL: serial,
      TEAMFLOW_WITNESS_PORT: String((controlServer.address() as AddressInfo).port),
      TEAMFLOW_WITNESS_BUSINESS: input.business,
      TEAMFLOW_WITNESS_PASSWORD: testPassword,
      TEAMFLOW_WITNESS_STAFF_ONLY: staffOnly ? "1" : "0",
      ...(release
        ? {
            TEAMFLOW_WITNESS_ANDROID_PACKAGE: "com.localportfolio.teamflow.rehearsal",
            TEAMFLOW_WITNESS_RELEASE: "1",
          }
        : {}),
    },
    stdio: "inherit",
    windowsHide: true,
  })
  const status = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  assert.equal(status, 0, "Android handover witness failed")
  if (!staffOnly) {
    assert.ok(release ? createKeys.length >= 3 : createKeys.length === 3)
    assert.equal(createKeys[0], createKeys[1])
    assert.equal(new Set(createKeys).size, 2)
    assert.notEqual(createKeys[0], createKeys.at(-1))
  }
  const { rows } = await db.owner.query(`SELECT
    (SELECT count(*)::int FROM tasks) AS tasks,
    (SELECT count(*)::int FROM task_versions WHERE version=1) AS versions,
    (SELECT count(*)::int FROM audit_events WHERE action='task.assigned') AS creates,
    (SELECT count(*)::int FROM tasks WHERE state='completed') AS completed,
    (SELECT count(*)::int FROM time_observations) AS observations`)
  const expectedTasks = staffOnly ? 1 : 2
  assert.deepEqual(rows, [
    {
      tasks: expectedTasks,
      versions: expectedTasks,
      creates: expectedTasks,
      completed: 1,
      observations: release ? 2 : 1,
    },
  ])
  if (release) {
    const reviewed = await db.owner.query(`
      SELECT count(DISTINCT entry.id)::int AS intervals, count(*)::int AS accepted
      FROM time_entries entry
      JOIN time_observation_resolutions resolution ON (resolution.business_id, resolution.interval_id) = (entry.business_id, entry.id)
      JOIN time_observations observation ON (observation.business_id, observation.id) = (resolution.business_id, resolution.observation_id)
      WHERE resolution.resolution='accepted' AND resolution.reviewer_id <> entry.employee_id
        AND ((observation.kind='clock_in' AND observation.captured_at=entry.started_at)
          OR (observation.kind='clock_out' AND observation.captured_at=entry.ended_at))`)
    assert.deepEqual(reviewed.rows, [{ intervals: 1, accepted: 2 }])
  }
  console.log(JSON.stringify({ event: "android.handover_witness", ...rows[0] }))
} finally {
  for (const port of release ? [] : ["tcp:5751", "tcp:5752"]) {
    try {
      device("reverse", "--remove", port)
    } catch {
      // The dedicated emulator may have stopped.
    }
  }
  if (relay.listening) await new Promise<void>((resolve) => relay.close(() => resolve()))
  if (release && controlServer.listening)
    await new Promise<void>((resolve) => controlServer.close(() => resolve()))
  await api.close()
  await db.owner.end()
  await db.close()
}

async function releaseFixture(settings: ReturnType<typeof releaseHttpSettings>) {
  const runtime = db.openApp()
  const server = teamflowServer(runtime, { ...settings, allowBootstrap: true })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(settings.port, settings.bind, resolve)
  })
  return {
    origin: settings.origin.origin,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await runtime.end()
    },
  }
}
