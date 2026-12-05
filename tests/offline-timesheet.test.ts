import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import test from "node:test"
import { digest } from "../server/credentials.ts"
import { inTransaction } from "../server/db.ts"
import { migrate } from "../server/migrate.ts"
import { clockReceipt, reconciliationQueue, reconciliationReceipt } from "../src/domain/clock.ts"
import { timesheet, weekWindow } from "../src/domain/timesheets.ts"
import { addLocation, client, decode, enroll, expectFailure } from "./fixture.ts"
import { periodFixture } from "./timesheet-fixture.ts"

const weekStart = "2026-10-26"

test("TF-03 legacy acknowledgement cannot clear pending work after submission", async (t) => {
  const { db, staff, supervisor, identity, location, insertEntry } = await periodFixture(t, 5)
  const onlineId = await insertEntry(onlineStart, onlineEnd)
  const periodId = randomUUID()
  const punchId = randomUUID()
  const operationId = randomUUID()
  const reviewKey = randomUUID()
  const employee = identity.member.id
  const business = identity.business.id
  const reviewer = (await supervisor.member.me()).member.id
  const window = weekWindow(weekStart, location.zone)
  const capturedAt = offlineStart
  const receivedAt = offlineEnd
  const body = { reason: "Legacy acknowledgement only" }
  const route = `/v1/observations/${punchId}/decision`
  const legacy = {
    id: punchId,
    location,
    operationId,
    kind: "clock_in",
    capturedAt,
    receivedAt,
    discrepancy: "offline",
    entryId: null,
    dependsOn: null,
    note: null,
    decision: { ...body, decidedAt: receivedAt },
  }
  await inTransaction(db.owner, async (tx) => {
    await tx.query(
      `INSERT INTO timesheets (business_id,id,employee_id,location_id,week_start,zone,from_at,to_at,current_revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1)`,
      [business, periodId, employee, location.id, weekStart, location.zone, window.from, window.to],
    )
    await tx.query(
      "INSERT INTO timesheet_versions (business_id,timesheet_id,revision,intervals) VALUES ($1,$2,1,$3)",
      [
        business,
        periodId,
        JSON.stringify([
          {
            entryId: onlineId,
            startsAt: onlineStart,
            endsAt: onlineEnd,
            originalStart: onlineStart,
            originalEnd: onlineEnd,
          },
        ]),
      ],
    )
    await tx.query(
      `INSERT INTO time_observations (business_id,id,employee_id,location_id,operation_id,kind,captured_at,received_at,discrepancy)
       VALUES ($1,$2,$3,$4,$5,'clock_in',$6,$7,'offline')`,
      [business, punchId, employee, location.id, operationId, capturedAt, receivedAt],
    )
    await tx.query("INSERT INTO time_observation_decisions VALUES ($1,$2,$3,$4,$5)", [
      business,
      punchId,
      reviewer,
      body.reason,
      receivedAt,
    ])
    await tx.query(
      "INSERT INTO command_receipts (business_id,member_id,operation_id,fingerprint,result) VALUES ($1,$2,$3,$4,$5)",
      [business, reviewer, reviewKey, digest(JSON.stringify([route, body])), JSON.stringify(legacy)],
    )
  })
  await migrate(db.owner)
  await migrate(db.owner)
  const saved = decode(timesheet, await staff.member.send(`/v1/timesheets/${periodId}`))
  assert.equal(saved.totalMs, 2 * hour)
  assert.equal(saved.intervals[0]?.entryId, onlineId)
  assert.deepEqual(await supervisor.member.send(route, body, reviewKey), { status: 200, body: legacy })
  assert.deepEqual(
    decode(reconciliationQueue, await supervisor.member.send("/v1/clock/reconciliation")).map(
      ({ id, decision }) => ({ id, decision }),
    ),
    [{ id: punchId, decision: null }],
  )
  expectFailure(
    await supervisor.member.send(`/v1/timesheets/${periodId}/review`, {
      expectedRevision: 1,
      decision: "approved",
      reason: "Reviewed synthetic week",
    }),
    409,
    "PERIOD_OBSERVATIONS",
  )
})

async function sendOfflinePair(member: ReturnType<typeof client>, locationId: string, start: string, end: string) {
  const key = randomUUID()
  const input = { locationId, kind: "clock_in", capturedAt: start }
  const first = decode(clockReceipt, await member.send("/v1/observations", input, key))
  const last = decode(
    clockReceipt,
    await member.send("/v1/observations", {
      locationId,
      kind: "clock_out",
      capturedAt: end,
      dependsOn: key,
    }),
  )
  assert.equal(first.outcome, "awaiting_review")
  assert.equal(last.outcome, "awaiting_review")
  assert.deepEqual(decode(clockReceipt, await member.send("/v1/observations", input, key)), first)
  return {
    start: first.observation,
    end: last.observation,
    path: `/v1/observations/${last.observation.id}/reconcile`,
  }
}

const hour = 3_600_000
const onlineStart = "2026-11-01T01:00:00.000Z"
const onlineEnd = "2026-11-01T03:00:00.000Z"
const offlineStart = "2026-11-01T05:00:00.000Z"
const offlineEnd = "2026-11-01T08:00:00.000Z"
const accept = { outcome: "accepted", reason: "Verified both device captures" }
const approval = { decision: "approved", reason: "Verified total time" }

test("TF-03 accepts a pair once after atomic rollback, a lost reply, and restart", async (t) => {
  const { db, api, staff, supervisor, identity, admin, location, insertEntry, restart } = await periodFixture(t)
  const onlineId = await insertEntry(onlineStart, onlineEnd)
  const other = await enroll(admin, api.origin, "period-racing-reviewer", "supervisor", location.id)
  const annex = await addLocation(admin, "Reconciliation annex")
  const remote = await enroll(admin, api.origin, "period-remote-reviewer", "supervisor", annex)
  const week = decode(
    timesheet,
    await staff.member.send("/v1/timesheets", {
      locationId: location.id,
      weekStart: weekStart,
      expectedRevision: 0,
    }),
  )
  assert.equal(week.totalMs, 2 * hour)
  const detail = `/v1/timesheets/${week.id}`
  const pair = await sendOfflinePair(staff.member, location.id, offlineStart, offlineEnd)
  const rawBefore = await db.owner.query("SELECT * FROM time_observations ORDER BY id")
  const queued = decode(reconciliationQueue, await supervisor.member.send("/v1/clock/reconciliation"))
  assert.equal(queued.length, 1)
  assert.equal(queued[0]?.id, pair.end.id)
  assert.equal(queued[0]?.start?.id, pair.start.id)
  assert.deepEqual(decode(reconciliationQueue, await remote.member.send("/v1/clock/reconciliation")), [])
  expectFailure(await remote.member.send(pair.path, accept), 404, "NOT_FOUND")
  expectFailure(
    await remote.member.send(`${detail}/review`, { ...approval, expectedRevision: 1 }),
    404,
    "NOT_FOUND",
  )
  await db.owner.query("UPDATE memberships SET role='supervisor' WHERE id=$1", [identity.member.id])
  expectFailure(await staff.member.send(pair.path, accept), 403, "FORBIDDEN")
  expectFailure(
    await staff.member.send(`${detail}/review`, { ...approval, expectedRevision: 1 }),
    403,
    "FORBIDDEN",
  )
  await db.owner.query("UPDATE memberships SET role='staff' WHERE id=$1", [identity.member.id])
  expectFailure(
    await supervisor.member.send(`${detail}/review`, { ...approval, expectedRevision: 1 }),
    409,
    "PERIOD_OBSERVATIONS",
  )

  // Abort at receipt insertion, after the provisional interval, decisions, audit and revision writes.
  const operation = randomUUID()
  await db.owner.query(`
    CREATE FUNCTION fail_fixture_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic receipt failure'; END $$;
    CREATE TRIGGER fail_fixture_receipt BEFORE INSERT ON command_receipts
      FOR EACH ROW EXECUTE FUNCTION fail_fixture_receipt();
  `)
  try {
    expectFailure(await supervisor.member.send(pair.path, accept, operation), 500, "SERVER_ERROR")
  } finally {
    await db.owner.query(
      "DROP TRIGGER fail_fixture_receipt ON command_receipts; DROP FUNCTION fail_fixture_receipt()",
    )
  }
  assert.deepEqual(decode(timesheet, await staff.member.send(detail)), week)
  assert.equal((await db.owner.query("SELECT id FROM time_entries")).rowCount, 1)
  assert.equal((await db.owner.query("SELECT observation_id FROM time_observation_resolutions")).rowCount, 0)
  assert.equal(
    (await db.owner.query("SELECT id FROM audit_events WHERE action='clock.observation_accepted'")).rowCount,
    0,
  )

  const raw = createServer(async (request, response) => {
    const writes = [
      supervisor.member.send(pair.path, accept, operation),
      other.member.send(pair.path, accept, contenderOperation),
    ]
    request.resume()
    try {
      results = await Promise.all(writes)
    } catch (error) {
      transportFailure = error
    } finally {
      response.destroy()
    }
  })
  const contenderOperation = randomUUID()
  let results: Awaited<ReturnType<typeof staff.member.send>>[] = []
  let transportFailure: unknown
  await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve))
  try {
    const address = raw.address() as AddressInfo
    await assert.rejects(fetch(`http://127.0.0.1:${address.port}`, { signal: AbortSignal.timeout(5000) }))
  } finally {
    await new Promise<void>((resolve) => raw.close(() => resolve()))
  }
  assert.ifError(transportFailure)
  const index = results.findIndex((result) => result.status === 200)
  const winner = results[index]
  const loser = results[1 - index]
  assert.ok(winner && loser)
  expectFailure(loser, 409, "OBSERVATION_REVIEWED")
  const receipt = decode(reconciliationReceipt, winner)
  const decision = receipt.observations[0]?.decision
  assert.equal(decision?.outcome, "accepted")
  assert.equal(decision.counterpartId, pair.end.id)
  assert.equal(receipt.observations[1]?.decision?.intervalId, decision.intervalId)
  assert.deepEqual((await db.owner.query("SELECT * FROM time_observations ORDER BY id")).rows, rawBefore.rows)

  const restored = await restart()
  const retry = index === 0 ? client(restored, supervisor.token) : client(restored, other.token)
  assert.deepEqual(
    decode(
      reconciliationReceipt,
      await retry.send(pair.path, accept, index === 0 ? operation : contenderOperation),
    ),
    receipt,
  )
  expectFailure(await retry.send(`${detail}/review`, { ...approval, expectedRevision: 1 }), 409, "PERIOD_STALE")
  const proposed = decode(timesheet, await retry.send(detail))
  assert.equal(proposed.revision, 2)
  assert.equal(proposed.previousRevision, 1)
  assert.deepEqual(
    proposed.intervals.map(({ entryId }) => entryId),
    [onlineId, decision.intervalId],
  )
  assert.equal(proposed.totalMs, 5 * hour)
  const body = { ...approval, expectedRevision: 2 }
  const submissions = [supervisor.token, other.token].map((token) => ({ token, key: randomUUID() }))
  const approvals = await Promise.all(
    submissions.map(({ token, key }) => client(restored, token).send(`${detail}/review`, body, key)),
  )
  const accepted = approvals.findIndex(({ status }) => status === 200)
  const confirmed = approvals[accepted]
  const refused = approvals[1 - accepted]
  const approver = submissions[accepted]
  assert.ok(confirmed && refused && approver)
  expectFailure(refused, 409, "PERIOD_STALE")
  const approved = decode(timesheet, confirmed)
  assert.equal(approved.state, "approved")
  assert.equal(approved.totalMs, 5 * hour)
  const restartedAgain = await restart()
  const saved = decode(timesheet, await client(restartedAgain, staff.token).send(detail))
  assert.deepEqual(saved, approved)
  const afterRestart = client(restartedAgain, approver.token)
  assert.deepEqual(decode(timesheet, await afterRestart.send(`${detail}/review`, body, approver.key)), approved)
  const counts = await db.owner.query(
    `SELECT
    (SELECT count(*)::int FROM time_entries) AS intervals,
    (SELECT count(*)::int FROM time_observation_resolutions WHERE resolution='accepted') AS accepted,
    (SELECT count(*)::int FROM command_receipts WHERE operation_id IN ($1,$2)) AS receipts,
    (SELECT count(*)::int FROM audit_events WHERE action='clock.observation_accepted') AS decisions,
    (SELECT count(*)::int FROM timesheet_reviews WHERE decision='approved') AS approvals`,
    [operation, contenderOperation],
  )
  assert.deepEqual(counts.rows[0], { intervals: 2, accepted: 2, receipts: 1, decisions: 1, approvals: 1 })
})

test("TF-03 excludes a linked pair with its reason and revises an approved week if a later pair is accepted", async (t) => {
  const { db, staff, supervisor, admin, location, insertEntry } = await periodFixture(t)
  await insertEntry(onlineStart, onlineEnd)
  const pair = await sendOfflinePair(staff.member, location.id, offlineStart, offlineEnd)
  const submit = { locationId: location.id, weekStart: weekStart, expectedRevision: 0 }
  expectFailure(await staff.member.send("/v1/timesheets", submit), 409, "PERIOD_OBSERVATIONS")
  const reason = "Captures were part of an offline drill"
  const excluded = decode(
    reconciliationReceipt,
    await supervisor.member.send(pair.path, {
      outcome: "excluded",
      includeStart: true,
      reason,
    }),
  )
  assert.deepEqual(
    excluded.observations.map(({ decision }) => ({
      outcome: decision?.outcome,
      reason: decision?.reason,
      interval: decision?.intervalId,
    })),
    [
      { outcome: "excluded", reason, interval: null },
      { outcome: "excluded", reason, interval: null },
    ],
  )
  assert.deepEqual(decode(reconciliationQueue, await supervisor.member.send("/v1/clock/reconciliation")), [])
  const week = decode(timesheet, await staff.member.send("/v1/timesheets", submit))
  const detail = `/v1/timesheets/${week.id}`
  const first = decode(
    timesheet,
    await supervisor.member.send(`${detail}/review`, { ...approval, expectedRevision: 1 }),
  )
  assert.equal(first.totalMs, 2 * hour)
  assert.equal((await db.owner.query("SELECT id FROM time_entries")).rowCount, 1)
  const overlap = await sendOfflinePair(staff.member, location.id, onlineStart, onlineEnd)
  expectFailure(await supervisor.member.send(overlap.path, accept), 409, "OBSERVATION_OVERLAP")
  const reversed = await sendOfflinePair(staff.member, location.id, offlineEnd, offlineStart)
  expectFailure(await supervisor.member.send(reversed.path, accept), 409, "OBSERVATION_TIME_ORDER")
  for (const rejected of [overlap, reversed]) {
    decode(
      reconciliationReceipt,
      await supervisor.member.send(rejected.path, {
        outcome: "excluded",
        includeStart: true,
        reason,
      }),
    )
  }
  expectFailure(await supervisor.member.send(pair.path, accept), 409, "OBSERVATION_REVIEWED")
  const later = await sendOfflinePair(staff.member, location.id, offlineStart, offlineEnd)
  const lonely = await sendOfflinePair(staff.member, location.id, offlineStart, offlineEnd)
  expectFailure(
    await supervisor.member.send(`/v1/observations/${lonely.start.id}/reconcile`, accept),
    409,
    "OBSERVATION_PAIR_REQUIRED",
  )
  decode(reconciliationReceipt, await supervisor.member.send(later.path, accept))
  const superseding = decode(timesheet, await staff.member.send(detail))
  assert.equal(superseding.state, "submitted")
  assert.equal(superseding.totalMs, 5 * hour)
  assert.deepEqual(decode(timesheet, await staff.member.send(`${detail}/revisions/1`)), first)
  expectFailure(await admin.send(`${detail}/export`, { expectedRevision: 2 }), 404, "NOT_FOUND")
  expectFailure(
    await supervisor.member.send(`${detail}/review`, { ...approval, expectedRevision: 2 }),
    409,
    "PERIOD_OBSERVATIONS",
  )
  decode(
    reconciliationReceipt,
    await supervisor.member.send(lonely.path, { outcome: "excluded", includeStart: true, reason }),
  )
  const second = decode(
    timesheet,
    await supervisor.member.send(`${detail}/review`, { ...approval, expectedRevision: 2 }),
  )
  assert.equal(second.state, "approved")
  assert.equal(second.totalMs, 5 * hour)
})

test("TF-03 records an accepted overnight pair in its store-local start week", async (t) => {
  const { staff, supervisor, location, insertEntry } = await periodFixture(t)
  await insertEntry(onlineStart, onlineEnd)
  const overnightStart = "2026-11-02T05:00:00.000Z"
  const overnightEnd = "2026-11-02T08:00:00.000Z"
  const pair = await sendOfflinePair(staff.member, location.id, overnightStart, overnightEnd)
  const receipt = decode(reconciliationReceipt, await supervisor.member.send(pair.path, accept))
  const week = decode(
    timesheet,
    await staff.member.send("/v1/timesheets", {
      locationId: location.id,
      weekStart,
      expectedRevision: 0,
    }),
  )
  assert.equal(week.totalMs, 5 * hour)
  assert.equal(week.intervals[1]?.entryId, receipt.observations[0]?.decision?.intervalId)
  assert.equal(week.intervals[1]?.startsAt, overnightStart)
  assert.equal(week.intervals[1]?.endsAt, overnightEnd)
  expectFailure(
    await staff.member.send("/v1/timesheets", {
      locationId: location.id,
      weekStart: "2026-11-02",
      expectedRevision: 0,
    }),
    409,
    "PERIOD_EMPTY",
  )
})
