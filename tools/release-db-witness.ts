import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { inTransaction, openReleaseDatabase } from "../server/db.ts"
import { teamflowServer } from "../server/http.ts"
import { identify } from "../server/identity.ts"
import { migrate } from "../server/migrate.ts"
import { releaseHttpSettings, releaseProfile } from "../server/release-config.ts"
import { task } from "../src/domain/tasks.ts"
import { client, decode, enroll, expectFailure, firstBusiness } from "../tests/fixture.ts"

assert.equal(releaseProfile(process.env), "rehearsal")
const settings = releaseHttpSettings(process.env)
assert.equal(settings.origin.hostname, "127.0.0.1")
const owner = openReleaseDatabase(process.env, "migration")
const runtime = openReleaseDatabase(process.env, "runtime")
const server = teamflowServer(runtime, { ...settings, allowBootstrap: true })
try {
  const bootstrap = await owner.query("SELECT to_regclass('public.businesses') AS table")
  assert.equal(bootstrap.rows[0]?.table, null, "Use a new disposable rehearsal database.")
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(settings.port, settings.bind, resolve)
  })
  const { admin } = await firstBusiness(owner, settings.origin.origin, 6)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const first = await enroll(admin, settings.origin.origin, "tls-first", "staff", location.id)
  const second = await enroll(admin, settings.origin.origin, "tls-second", "staff", location.id)
  const supervisor = await enroll(admin, settings.origin.origin, "tls-lead", "supervisor", location.id)
  assert.equal((await fetch(`${settings.origin.origin}/healthz`)).status, 503)
  await migrate(owner)
  await migrate(owner)
  assert.deepEqual(await (await fetch(`${settings.origin.origin}/healthz`)).json(), { ready: true })
  const badOrigin = await fetch(`${settings.origin.origin}/v1/me`, { headers: { Origin: "https://example.org" } })
  assert.equal(badOrigin.status, 400)

  await assert.rejects(runtime.query("CREATE TABLE public.denied (id int)"), { code: "42501" })
  const tls = await inTransaction(runtime, (tx) =>
    tx.query("SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()"),
  )
  assert.equal(tls.rows[0]?.ssl, true)

  const input = {
    title: "Protected pool fixture",
    priority: "normal",
    dueAt: "2026-12-15T21:00:00Z",
    locationId: location.id,
    assigneeId: (await first.member.me()).member.id,
  }
  const operation = randomUUID()
  const send = () => supervisor.member.send("/v1/tasks", input, operation)
  const [a, b] = await Promise.all([send(), send()])
  const assignment = decode(task, a)
  assert.deepEqual(decode(task, b), assignment)
  await assertPoolIsolation(first.token, second.token, assignment.id)

  const record = await owner.query(`
    SELECT (SELECT count(*)::int FROM tasks) AS tasks,
           (SELECT count(*)::int FROM task_versions) AS versions,
           (SELECT count(*)::int FROM audit_events WHERE action='task.assigned') AS assignments`)
  assert.deepEqual(record.rows, [{ tasks: 1, versions: 1, assignments: 1 }])
  const current = await supervisor.member.me()
  await owner.query("DELETE FROM location_grants WHERE business_id=$1 AND member_id=$2 AND location_id=$3", [
    current.business.id,
    current.member.id,
    location.id,
  ])
  expectFailure(await send(), 404, "NOT_FOUND")
  await owner.query("UPDATE sessions SET expires_at=now() - interval '1 second'")
  expectFailure(await client(settings.origin.origin, first.token).send("/v1/me"), 401, "UNAUTHORIZED")
  console.log(JSON.stringify({ event: "release.postgres_tls", ...record.rows[0], distinctConnections: 2 }))
} finally {
  if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
  await Promise.all([owner.end(), runtime.end()])
}

async function assertPoolIsolation(first: string, second: string, taskId: string) {
  const bothScoped = Promise.withResolvers<void>()
  const rollback = new Error("Fixture rollback")
  let scoped = 0
  const check = (token: string, visible: number) =>
    inTransaction(runtime, async (tx) => {
      await identify(tx, token)
      if (++scoped === 2) bothScoped.resolve()
      await bothScoped.promise
      const rows = await tx.query(
        "SELECT pg_backend_pid() AS pid, EXISTS (SELECT FROM tasks WHERE id=$1) AS visible",
        [taskId],
      )
      assert.equal(Number(rows.rows[0]?.visible), visible)
      return rows.rows[0]?.pid
    })
  const [firstPid, secondPid] = await Promise.all([check(first, 1), check(second, 0)])
  assert.notEqual(firstPid, secondPid)
  await assert.rejects(
    inTransaction(runtime, async (tx) => {
      await identify(tx, first)
      throw rollback
    }),
    rollback,
  )
  const connections = await Promise.all([runtime.connect(), runtime.connect()])
  try {
    const after = await Promise.all(
      connections.map((tx) =>
        tx.query("SELECT pg_backend_pid() AS pid, nullif(current_setting('teamflow.member', true), '') AS member"),
      ),
    )
    assert.notEqual(after[0]?.rows[0]?.pid, after[1]?.rows[0]?.pid)
    assert.deepEqual(
      after.map(({ rows }) => rows[0]?.member),
      [null, null],
    )
  } finally {
    for (const tx of connections) tx.release()
  }
}
