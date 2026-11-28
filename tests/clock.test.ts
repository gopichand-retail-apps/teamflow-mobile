import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test, { type TestContext } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import {
  clockReceipt,
  clockSnapshot,
  observation,
  reconciliationReceipt,
  reviewQueue,
} from "../src/domain/clock.ts"
import { sessionResult, shift } from "../src/domain/contracts.ts"
import { zonedEditValue } from "../src/domain/time.ts"
import {
  addLocation,
  apiFixture,
  client,
  databaseFixture,
  decode,
  enroll,
  expectFailure,
  firstBusiness,
  testPassword,
} from "./fixture.ts"

const inPath = "/v1/time-entries/clock-in"
const observations = "/v1/observations"

async function clockFixture(t: TestContext) {
  const db = await databaseFixture()
  const api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin, open, input } = await firstBusiness(db.owner, api.origin)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const staff = await enroll(admin, api.origin, "clock-staff", "staff", location.id)
  const boss = await enroll(admin, api.origin, "clock-lead", "supervisor", location.id)
  return { db, api, admin, input, location, staff: staff.member, boss: boss.member, open }
}

test("TF-02 confirms one online clock-in across separate sessions and replays a dropped result", async (t) => {
  const { db, api, admin, input, location, staff, boss, open } = await clockFixture(t)
  const other = await enroll(admin, api.origin, "other-staff", "staff", location.id)
  const subject = await staff.me()
  const second = decode(
    sessionResult,
    await open.send("/v1/auth/sign-in", {
      business: input.business,
      handle: "clock-staff",
      password: testPassword,
    }),
  )
  const secondDevice = client(api.origin, second.token)
  const body = { locationId: location.id, capturedAt: new Date(Date.now() - 5 * 60000).toISOString() }
  expectFailure(await staff.send(inPath, body), 409, "CLOCK_REASON_REQUIRED")
  expectFailure(await boss.send(inPath, body), 403, "FORBIDDEN")
  expectFailure(await admin.send("/v1/clock"), 403, "FORBIDDEN")
  expectFailure(await open.send("/v1/clock"), 401, "UNAUTHORIZED")
  assert.deepEqual(decode(clockSnapshot, await staff.send("/v1/clock")), {
    open: null,
    entries: [],
    observations: [],
  })

  const now = Date.now()
  const start = zonedEditValue(new Date(now - 3600000).toISOString(), location.zone)
  const end = zonedEditValue(new Date(now + 3600000).toISOString(), location.zone)
  const draft = decode(
    shift,
    await boss.send("/v1/shifts", {
      locationId: location.id,
      employeeId: subject.member.id,
      startLocal: start.local,
      endLocal: end.local,
      startOffset: start.offset,
      endOffset: end.offset,
    }),
  )
  const published = decode(shift, await boss.send(`/v1/shifts/${draft.id}/publish`, { expectedRevision: 1 }))
  const key1 = randomUUID()
  const key2 = randomUUID()
  const guard = await db.owner.connect()
  const writes: ReturnType<typeof staff.send>[] = []
  try {
    await guard.query("BEGIN")
    await guard.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 2))", [
      `${subject.business.id}:${subject.member.id}`,
    ])
    writes.push(staff.send(inPath, body, key1), secondDevice.send(inPath, body, key2))
    const deadline = Date.now() + 2000
    let blocked = 0
    while (blocked < 2 && Date.now() < deadline) {
      const result = await db.owner.query<{ count: number }>(
        "SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0",
      )
      blocked = result.rows[0]?.count ?? 0
      if (blocked < 2) await delay(15)
    }
    assert.equal(blocked, 2, "Two API transactions must be waiting on distinct connections")
  } finally {
    await guard.query("ROLLBACK")
    guard.release()
  }
  const results = await Promise.all(writes)
  const winner = results.findIndex((result) => result.status === 200)
  assert.ok(winner >= 0)
  const [accepted, refused] = [results[winner], results[1 - winner]]
  assert.ok(accepted && refused)
  expectFailure(refused, 409, "CLOCK_ALREADY_IN")
  const receipt = decode(clockReceipt, accepted)
  assert.equal(receipt.outcome, "confirmed")
  assert.equal(receipt.entry.shiftId, published.id)
  assert.equal(receipt.entry.shiftRevision, published.revision)
  assert.equal(receipt.capturedAt, body.capturedAt)
  assert.equal(receipt.receivedAt, receipt.effectiveAt)
  assert.ok(Date.parse(receipt.effectiveAt) - Date.parse(receipt.capturedAt) >= 5 * 60000)

  const winnerKey = winner === 0 ? key1 : key2
  assert.deepEqual(
    decode(clockReceipt, await secondDevice.send(observations, { ...body, kind: "clock_in" }, winnerKey)),
    receipt,
  )
  expectFailure(
    await secondDevice.send(observations, { ...body, kind: "clock_in", reason: "Changed input" }, winnerKey),
    409,
    "IDEMPOTENCY_CONFLICT",
  )
  const loserLocation = await addLocation(admin, "Clock annex")
  expectFailure(await staff.send(inPath, { ...body, locationId: loserLocation }), 404, "NOT_FOUND")
  const closePath = `/v1/time-entries/${receipt.entry.id}/clock-out`
  expectFailure(await other.member.send(closePath, { ...body, expectedRevision: 1 }), 404, "NOT_FOUND")
  expectFailure(await staff.send(closePath, { ...body, expectedRevision: 2 }), 409, "CLOCK_STALE")
  const closeKey = randomUUID()
  const out = { ...body, capturedAt: new Date().toISOString(), expectedRevision: 1 }
  const closed = decode(clockReceipt, await staff.send(closePath, out, closeKey))
  assert.equal(closed.outcome, "confirmed")
  assert.equal(closed.entry.version, 2)
  assert.ok(closed.entry.endedAt && closed.entry.endedAt > receipt.entry.startedAt)
  assert.deepEqual(
    decode(
      clockReceipt,
      await secondDevice.send(
        observations,
        {
          kind: "clock_out",
          entryId: receipt.entry.id,
          ...out,
        },
        closeKey,
      ),
    ),
    closed,
  )
  expectFailure(await staff.send(closePath, out), 409, "CLOCK_STALE")
  assert.deepEqual(decode(clockSnapshot, await other.member.send("/v1/clock")), {
    open: null,
    entries: [],
    observations: [],
  })
  const saved = decode(clockSnapshot, await secondDevice.send("/v1/clock"))
  assert.deepEqual(saved, { open: null, entries: [closed.entry], observations: [] })
  const counts = await db.owner.query("SELECT action FROM audit_events WHERE target_id = $1 ORDER BY revision", [
    receipt.entry.id,
  ])
  assert.deepEqual(counts.rows, [{ action: "clock.clock_in" }, { action: "clock.clock_out" }])
})

test("TF-02 keeps offline and skewed captures immutable and limits review to the assigned supervisor", async (t) => {
  const { db, api, admin, location, staff, boss, open } = await clockFixture(t)
  const annex = await addLocation(admin, "Separate")
  const other = await enroll(admin, api.origin, "remote-reviewer", "supervisor", annex)
  const now = Date.now()
  const base = { locationId: location.id, capturedAt: new Date(now - 60000).toISOString() }
  const inKey = randomUUID()
  const received = decode(clockReceipt, await staff.send(observations, { ...base, kind: "clock_in" }, inKey))
  assert.equal(received.outcome, "awaiting_review")
  assert.equal(received.observation.discrepancy, "offline")
  const laterOnline = decode(clockReceipt, await staff.send(inPath, base, inKey))
  assert.deepEqual(laterOnline, received)

  const out = { kind: "clock_out", dependsOn: inKey, locationId: location.id }
  for (const [delta, expected] of [
    [-120000, "reversed"],
    [0, "offline"],
    [86400000, "skew"],
  ] as const) {
    const capturedAt = new Date(now + delta).toISOString()
    const stored = decode(clockReceipt, await staff.send(observations, { ...out, capturedAt }))
    assert.equal(stored.outcome, "awaiting_review")
    assert.equal(stored.observation.discrepancy, expected)
    assert.equal(stored.observation.capturedAt, capturedAt)
    assert.equal(stored.observation.dependsOn, inKey)
  }

  const unpaired = decode(
    clockReceipt,
    await staff.send(observations, {
      ...out,
      capturedAt: new Date(now).toISOString(),
      dependsOn: randomUUID(),
    }),
  )
  assert.equal(unpaired.outcome, "awaiting_review")
  assert.equal(unpaired.observation.discrepancy, "unpaired")
  assert.equal(decode(clockSnapshot, await staff.send("/v1/clock")).entries.length, 0)
  assert.deepEqual(decode(reviewQueue, await other.member.send("/v1/clock/review")), [])
  expectFailure(await staff.send("/v1/clock/review"), 403, "FORBIDDEN")
  expectFailure(await admin.send("/v1/clock/review"), 403, "FORBIDDEN")

  const queue = decode(reviewQueue, await boss.send("/v1/clock/review"))
  assert.equal(queue.length, 5)
  assert.equal(queue[0]?.employee.name, "Fixture clock-staff")
  const path = `/v1/observations/${received.observation.id}/decision`
  const reason = { reason: "Checked fixture capture history" }
  expectFailure(await other.member.send(path, reason), 404, "NOT_FOUND")
  expectFailure(await staff.send(path, reason), 403, "FORBIDDEN")
  expectFailure(await boss.send(path, { reason: " " }), 400, "INVALID_INPUT")
  const decisionKey = randomUUID()
  expectFailure(await boss.send(path, reason, decisionKey), 409, "OBSERVATION_DECISION_UPGRADE")
  const reconcile = `/v1/observations/${received.observation.id}/reconcile`
  const decision = { ...reason, outcome: "excluded" }
  const receipt = decode(reconciliationReceipt, await boss.send(reconcile, decision, decisionKey))
  const reviewed = receipt.observations[0]
  assert.ok(reviewed)
  assert.equal(reviewed.decision?.reason, reason.reason)
  assert.equal(reviewed.capturedAt, received.observation.capturedAt)
  assert.deepEqual(decode(reconciliationReceipt, await boss.send(reconcile, decision, decisionKey)), receipt)
  expectFailure(await boss.send(reconcile, decision), 409, "OBSERVATION_REVIEWED")
  assert.equal(decode(reviewQueue, await boss.send("/v1/clock/review")).length, 4)
  const fresh = decode(clockSnapshot, await staff.send("/v1/clock"))
  assert.deepEqual(
    fresh.observations.find((row) => row.id === reviewed.id),
    observation.parse({
      ...reviewed,
      decision: { reason: reviewed.decision?.reason, decidedAt: reviewed.decision?.decidedAt },
    }),
  )
  assert.equal(fresh.open, null)
  const audit = await db.owner.query("SELECT action FROM audit_events WHERE target_id = $1 ORDER BY occurred_at", [
    reviewed.id,
  ])
  assert.deepEqual(audit.rows, [{ action: "clock.observation" }, { action: "clock.observation_excluded" }])
  await admin.send(`/v1/admin/memberships/${(await staff.me()).member.id}/revoke`, {})
  expectFailure(await staff.send(observations, { ...base, kind: "clock_in" }, inKey), 401, "UNAUTHORIZED")
  expectFailure(await open.send("/v1/clock"), 401, "UNAUTHORIZED")
})
