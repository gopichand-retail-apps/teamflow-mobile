import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { digest, randomCode } from "../server/credentials.ts"
import { inTransaction } from "../server/db.ts"
import { identify } from "../server/identity.ts"
import { sessionResult } from "../src/domain/contracts.ts"
import { task, taskConflict, taskConflictList, taskList, taskReceipt } from "../src/domain/tasks.ts"
import { resolveLocationInstant, ShiftTimeError } from "../src/domain/time.ts"
import {
  addLocation,
  apiFixture,
  client,
  databaseFixture,
  decode,
  enroll,
  expectFailure,
  firstBusiness,
} from "./fixture.ts"

test("task revisions preserve a former assignee's offline completion and scope supervisor reconciliation", async () => {
  const db = await databaseFixture()
  let service = await apiFixture(db.openApp(), true)
  try {
    const { admin, input, open } = await firstBusiness(db.owner, service.origin)
    const place = (await admin.me()).locations[0]
    assert.ok(place)
    const location = place.id
    const otherLocation = await addLocation(admin, "Fixture Overflow")
    const lead = await enroll(admin, service.origin, "lead", "supervisor", location)
    const otherLead = await enroll(admin, service.origin, "other-lead", "supervisor", otherLocation)
    const staff = await enroll(admin, service.origin, "first", "staff", location)
    const next = await enroll(admin, service.origin, "second", "staff", location)
    const wrong = await enroll(admin, service.origin, "third", "staff", otherLocation)
    const first = (await staff.member.me()).member.id
    const second = (await next.member.me()).member.id
    const outsider = (await wrong.member.me()).member.id
    const code = randomCode()
    await db.owner.query(
      "INSERT INTO bootstrap_codes (digest,expires_at) VALUES ($1,now() + interval '5 minutes')",
      [digest(code)],
    )
    const foreignAuth = decode(
      sessionResult,
      await open.send("/v1/auth/bootstrap", { ...input, business: "fixture-south", code }),
    )
    const foreign = client(service.origin, foreignAuth.token)
    const foreignPlace = (await foreign.me()).locations[0]
    assert.ok(foreignPlace)
    const foreignLead = await enroll(foreign, service.origin, "foreign-lead", "supervisor", foreignPlace.id)
    const payload = {
      title: "Audit aisle cards",
      priority: "high",
      dueAt: "2026-11-27T21:00:00Z",
      locationId: location,
      assigneeId: first,
    }
    expectFailure(await staff.member.send("/v1/tasks", payload), 403, "FORBIDDEN")
    expectFailure(await admin.send("/v1/tasks"), 403, "FORBIDDEN")
    expectFailure(await otherLead.member.send("/v1/tasks", payload), 404, "NOT_FOUND")
    expectFailure(await open.send("/v1/tasks"), 401, "UNAUTHORIZED")
    expectFailure(await lead.member.send("/v1/tasks", { ...payload, assigneeId: outsider }), 404, "NOT_FOUND")
    const creationKey = randomUUID()
    const created = decode(task, await lead.member.send("/v1/tasks", payload, creationKey))
    assert.deepEqual(decode(task, await lead.member.send("/v1/tasks", payload, creationKey)), created)
    expectFailure(
      await lead.member.send("/v1/tasks", { ...payload, title: "Different task" }, creationKey),
      409,
      "IDEMPOTENCY_CONFLICT",
    )
    const path = `/v1/tasks/${created.id}`
    const transition = `${path}/transitions`
    assert.deepEqual(decode(task, await staff.member.send(path)), created)
    assert.deepEqual(decode(taskList, await next.member.send("/v1/tasks")), [])
    expectFailure(await foreignLead.member.send(path), 404, "NOT_FOUND")
    expectFailure(await otherLead.member.send(path), 404, "NOT_FOUND")
    expectFailure(await lead.member.send(`${path}/unexpected`), 404, "NOT_FOUND")
    expectFailure(await lead.member.send(`${path}/unexpected`, {}), 404, "NOT_FOUND")
    expectFailure(await lead.member.send(transition, { action: "start", expectedRevision: 1 }), 403, "FORBIDDEN")
    expectFailure(
      await staff.member.send(transition, { action: "complete", expectedRevision: 1, capturedAt: payload.dueAt }),
      409,
      "TASK_TRANSITION",
    )
    const start = { action: "start", expectedRevision: 1 }
    const starts = await Promise.all([staff.member.send(transition, start), staff.member.send(transition, start)])
    const success = starts.find((reply) => reply.status === 200)
    const rejected = starts.find((reply) => reply.status === 409)
    assert.ok(success && rejected)
    assert.equal(decode(taskReceipt, success).outcome, "updated")
    expectFailure(rejected, 409, "TASK_STALE")
    expectFailure(
      await lead.member.send(transition, {
        action: "reassign",
        expectedRevision: 2,
        assigneeId: first,
        reason: "Same assignee",
      }),
      409,
      "TASK_TRANSITION",
    )
    const change = decode(
      taskReceipt,
      await lead.member.send(transition, {
        action: "reassign",
        expectedRevision: 2,
        assigneeId: second,
        reason: "Coverage moved",
      }),
    )
    assert.equal(change.outcome, "updated")
    assert.equal(change.task.state, "assigned")
    assert.equal(change.task.version, 3)
    expectFailure(await staff.member.send(path), 404, "NOT_FOUND")
    const completion = {
      action: "complete",
      expectedRevision: 2,
      capturedAt: payload.dueAt,
      note: "Cards checked offline",
    }
    expectFailure(await next.member.send(transition, completion), 404, "NOT_FOUND")
    const operationId = randomUUID()
    const report = decode(taskReceipt, await staff.member.send(transition, completion, operationId))
    assert.equal(report.outcome, "review")
    assert.equal(report.conflict.title, payload.title)
    assert.equal(report.conflict.expectedRevision, 2)
    assert.equal(report.conflict.note, completion.note)
    assert.equal(report.conflict.reason, null)
    assert.deepEqual(decode(task, await next.member.send(path)), change.task)
    assert.deepEqual(decode(taskConflictList, await staff.member.send("/v1/task-conflicts")), [report.conflict])
    assert.deepEqual(decode(taskConflictList, await otherLead.member.send("/v1/task-conflicts")), [])
    assert.deepEqual(decode(taskConflictList, await foreignLead.member.send("/v1/task-conflicts")), [])
    const review = `/v1/task-conflicts/${report.conflict.id}/review`
    const decision = { reason: "Verified prior work with fixture supervisor" }
    expectFailure(await staff.member.send(review, decision), 403, "FORBIDDEN")
    expectFailure(await otherLead.member.send(review, decision), 404, "NOT_FOUND")
    const reviewed = decode(taskConflict, await lead.member.send(review, decision))
    assert.equal(reviewed.reason, decision.reason)
    expectFailure(await lead.member.send(review, decision), 409, "OBSERVATION_REVIEWED")
    const connection = db.openApp()
    try {
      await inTransaction(connection, async (tx) => {
        await identify(tx, staff.token)
        assert.equal((await tx.query("SELECT id FROM tasks WHERE id=$1", [created.id])).rowCount, 0)
        assert.equal(
          (await tx.query("SELECT version FROM task_versions WHERE task_id=$1", [created.id])).rowCount,
          2,
        )
      })
    } finally {
      await connection.end()
    }
    await service.close()
    service = await apiFixture(db.openApp())
    const recoveredStaff = client(service.origin, staff.token)
    const recoveredNext = client(service.origin, next.token)
    const recoveredLead = client(service.origin, lead.token)
    assert.deepEqual(decode(taskReceipt, await recoveredStaff.send(transition, completion, operationId)), report)
    assert.deepEqual(decode(taskConflictList, await recoveredStaff.send("/v1/task-conflicts")), [reviewed])
    assert.deepEqual(decode(task, await recoveredNext.send(path)), change.task)

    const evolve = async (actor: typeof recoveredLead, input: unknown, version: number, state: string) => {
      const result = decode(taskReceipt, await actor.send(transition, input))
      assert.equal(result.outcome, "updated")
      assert.equal(result.task.version, version)
      assert.equal(result.task.state, state)
      return result.task
    }
    const edited = await evolve(
      recoveredLead,
      {
        action: "edit",
        title: "Check revised cards",
        priority: "low",
        dueAt: payload.dueAt,
        expectedRevision: 3,
      },
      4,
      "assigned",
    )
    assert.equal(edited.title, "Check revised cards")
    assert.equal(edited.details, null)
    await evolve(recoveredLead, { action: "cancel", reason: "Fixture check", expectedRevision: 4 }, 5, "cancelled")
    await evolve(
      recoveredLead,
      { action: "reopen", reason: "Fixture resumed", expectedRevision: 5 },
      6,
      "assigned",
    )
    await evolve(recoveredNext, { action: "start", expectedRevision: 6 }, 7, "in_progress")
    const completed = await evolve(
      recoveredNext,
      { action: "complete", capturedAt: payload.dueAt, expectedRevision: 7 },
      8,
      "completed",
    )
    assert.equal(completed.completionNote, null)
    const currentAdmin = client(
      service.origin,
      decode(
        sessionResult,
        await client(service.origin).send("/v1/auth/sign-in", {
          business: input.business,
          handle: input.handle,
          password: input.password,
        }),
      ).token,
    )
    assert.equal((await currentAdmin.send(`/v1/admin/memberships/${first}/revoke`, {})).status, 200)
    expectFailure(await recoveredStaff.send(transition, completion, operationId), 401, "UNAUTHORIZED")
    const checks = await db.owner.query(
      `SELECT (SELECT count(*)::int FROM task_versions) AS versions,
              (SELECT count(*)::int FROM task_conflicts) AS conflicts,
              (SELECT count(*)::int FROM task_conflict_reviews) AS reviews,
              (SELECT count(*)::int FROM audit_events WHERE action LIKE 'task.%') AS audit`,
    )
    assert.deepEqual(checks.rows[0], { versions: 8, conflicts: 1, reviews: 1, audit: 10 })
  } finally {
    await service.close()
    await db.owner.end()
    await db.close()
  }
})

test("due-time editing rejects a DST gap and distinguishes repeated hours", () => {
  const zone = "America/Chicago"
  assert.throws(
    () => resolveLocationInstant("2026-03-08T02:15", undefined, zone),
    (error) => error instanceof ShiftTimeError && error.code === "INVALID_LOCAL_TIME",
  )
  assert.throws(
    () => resolveLocationInstant("2026-11-01T01:15", undefined, zone),
    (error) => error instanceof ShiftTimeError && error.choices?.length === 2,
  )
  assert.equal(resolveLocationInstant("2026-11-01T01:15", "-05:00", zone), "2026-11-01T06:15:00.000Z")
  assert.equal(resolveLocationInstant("2026-11-01T01:15", "-06:00", zone), "2026-11-01T07:15:00.000Z")
})
