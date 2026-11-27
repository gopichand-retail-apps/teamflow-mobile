import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test, { type TestContext } from "node:test"
import { digest, randomCode } from "../server/credentials.ts"
import { sessionResult } from "../src/domain/contracts.ts"
import { clockReceipt, observation } from "../src/domain/clock.ts"
import { csvFile, lastClosedWeek, periodList, timesheet, weekWindow } from "../src/domain/timesheets.ts"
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

async function fixture(t: TestContext) {
  const db = await databaseFixture()
  let api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin, input, open } = await firstBusiness(db.owner, api.origin)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const staff = await enroll(admin, api.origin, "period-worker", "staff", location.id)
  const supervisor = await enroll(admin, api.origin, "period-reviewer", "supervisor", location.id)
  const identity = await staff.member.me()
  async function insertEntry(startsAt: string, endsAt: string | null) {
    const id = randomUUID()
    await db.owner.query(
      `INSERT INTO time_entries (business_id,id,employee_id,location_id,zone,exception_reason,version,
        started_at,start_captured_at,start_operation_id,ended_at,end_captured_at,end_operation_id)
        VALUES ($1,$2,$3,$4,$5,'Synthetic period witness',$6,$7,$7,$8,$9,$9,$10)`,
      [
        identity.business.id,
        id,
        identity.member.id,
        location?.id,
        location?.zone,
        endsAt ? 2 : 1,
        startsAt,
        randomUUID(),
        endsAt,
        endsAt ? randomUUID() : null,
      ],
    )
    return id
  }
  return {
    db,
    api,
    admin,
    open,
    input,
    staff,
    supervisor,
    identity,
    location,
    insertEntry,
    restart: async () => {
      await api.close()
      api = await apiFixture(db.openApp())
      return api.origin
    },
  }
}

const fall = { weekStart: "2026-10-26", startsAt: "2026-11-01T03:00:00.000Z", endsAt: "2026-11-01T12:00:00.000Z" }
const spring = {
  weekStart: "2026-03-02",
  startsAt: "2026-03-08T04:00:00.000Z",
  endsAt: "2026-03-08T11:00:00.000Z",
}

test("TF-03 freezes approved revisions, audits export, and reapproves independently corrected hours", async (t) => {
  const { db, api, admin, staff, supervisor, identity, location, insertEntry, restart, open, input } =
    await fixture(t)
  const second = await enroll(admin, api.origin, "correction-reviewer", "supervisor", location.id)
  const other = await enroll(admin, api.origin, "period-peer", "staff", location.id)
  const annex = await addLocation(admin, "Other location")
  const remote = await enroll(admin, api.origin, "other-reviewer", "supervisor", annex)
  await db.owner.query("UPDATE memberships SET name=$2 WHERE id=$1", [identity.member.id, '=Formula,"quoted"'])
  const entryId = await insertEntry(fall.startsAt, fall.endsAt)
  const base = { locationId: location.id, weekStart: fall.weekStart, expectedRevision: 0 }
  const endpoint = "/v1/timesheets"
  expectFailure(await admin.send(endpoint, base), 403, "FORBIDDEN")
  const submitted = decode(timesheet, await staff.member.send(endpoint, base))
  assert.equal(submitted.totalMs, 9 * 3600000)
  assert.equal(submitted.intervals[0]?.entryId, entryId)
  assert.equal(submitted.state, "submitted")
  assert.deepEqual(decode(periodList, await other.member.send(endpoint)), [])
  assert.deepEqual(decode(periodList, await remote.member.send(endpoint)), [])
  assert.deepEqual(decode(periodList, await admin.send(endpoint)), [])
  expectFailure(await staff.member.send(endpoint, base), 409, "PERIOD_STALE")
  const path = `${endpoint}/${submitted.id}`
  const approvedBody = { expectedRevision: 1, decision: "approved", reason: "Validated UTC clocks" }
  expectFailure(await staff.member.send(`${path}/review`, approvedBody), 403, "FORBIDDEN")
  expectFailure(
    await staff.member.send(`${path}/corrections`, {
      entryId,
      ...approvedBody,
      startsAt: fall.startsAt,
      endsAt: fall.endsAt,
    }),
    400,
    "INVALID_INPUT",
  )
  expectFailure(
    await staff.member.send(`${path}/corrections`, {
      entryId,
      expectedRevision: 1,
      startsAt: fall.startsAt,
      endsAt: fall.endsAt,
      reason: "Pending approval",
    }),
    409,
    "PERIOD_STALE",
  )
  expectFailure(await remote.member.send(`${path}/review`, approvedBody), 404, "NOT_FOUND")
  expectFailure(await admin.send(`${path}/export`, { expectedRevision: 1 }), 404, "NOT_FOUND")
  const approved = decode(timesheet, await supervisor.member.send(`${path}/review`, approvedBody))
  assert.equal(approved.state, "approved")
  assert.equal(approved.review?.reason, approvedBody.reason)
  assert.equal(approved.totalMs, submitted.totalMs)
  expectFailure(await supervisor.member.send(`${path}/review`, approvedBody), 409, "PERIOD_STALE")
  expectFailure(await supervisor.member.send(`${path}/export`, { expectedRevision: 1 }), 403, "FORBIDDEN")

  const exportKey = randomUUID()
  const exported = decode(csvFile, await admin.send(`${path}/export`, { expectedRevision: 1 }, exportKey))
  assert.equal(exported.filename, "teamflow-2026-10-26-r1.csv")
  assert.match(exported.contents, /"'=Formula,""quoted"""/)
  assert.match(exported.contents, /"32400000"\r\n$/)
  const foreignCode = randomCode()
  await db.owner.query(
    "INSERT INTO bootstrap_codes (digest,expires_at) VALUES ($1,now() + interval '5 minutes')",
    [digest(foreignCode)],
  )
  const foreign = decode(
    sessionResult,
    await open.send("/v1/auth/bootstrap", {
      ...input,
      code: foreignCode,
      business: "independent-fixture",
    }),
  )
  const foreignAdmin = client(api.origin, foreign.token)
  assert.deepEqual(decode(periodList, await foreignAdmin.send(endpoint)), [])
  expectFailure(await foreignAdmin.send(path), 404, "NOT_FOUND")
  expectFailure(await foreignAdmin.send(`${path}/export`, { expectedRevision: 1 }), 404, "NOT_FOUND")
  assert.deepEqual(
    decode(csvFile, await admin.send(`${path}/export`, { expectedRevision: 1 }, exportKey)),
    exported,
  )

  const proposal = {
    entryId,
    expectedRevision: 1,
    startsAt: fall.startsAt,
    endsAt: "2026-11-01T11:00:00.000Z",
    reason: "One hour was recorded during a break",
  }
  expectFailure(await other.member.send(`${path}/corrections`, proposal), 404, "NOT_FOUND")
  expectFailure(
    await supervisor.member.send(`${path}/corrections`, { ...proposal, entryId: randomUUID() }),
    404,
    "NOT_FOUND",
  )
  expectFailure(
    await supervisor.member.send(`${path}/corrections`, { ...proposal, endsAt: fall.endsAt }),
    409,
    "CORRECTION_NO_CHANGE",
  )
  expectFailure(
    await supervisor.member.send(`${path}/corrections`, { ...proposal, endsAt: "2026-11-01T13:00:00Z" }),
    409,
    "CORRECTION_BOUNDS",
  )
  const pending = decode(timesheet, await supervisor.member.send(`${path}/corrections`, proposal))
  const correction = pending.corrections[0]
  assert.ok(correction)
  const decidePath = `${path}/corrections/${correction.id}/review`
  const competing = decode(
    timesheet,
    await staff.member.send(`${path}/corrections`, {
      ...proposal,
      startsAt: "2026-11-01T04:00:00Z",
    }),
  ).corrections.find((item) => item.id !== correction.id)
  assert.ok(competing)
  expectFailure(await supervisor.member.send(decidePath, approvedBody), 403, "FORBIDDEN")
  const superseded = decode(timesheet, await second.member.send(decidePath, approvedBody))
  assert.equal(superseded.revision, 2)
  assert.equal(superseded.previousRevision, 1)
  assert.equal(superseded.state, "submitted")
  assert.equal(superseded.totalMs, 8 * 3600000)
  assert.equal(superseded.intervals[0]?.originalEnd, fall.endsAt)
  assert.equal(superseded.corrections.find((item) => item.id === correction.id)?.review?.decision, "approved")
  expectFailure(await admin.send(`${path}/export`, { expectedRevision: 2 }), 404, "NOT_FOUND")
  const oldCsv = decode(csvFile, await admin.send(`${path}/export`, { expectedRevision: 1 }))
  assert.deepEqual(oldCsv, exported)
  const competingPath = `${path}/corrections/${competing.id}/review`
  const atLatest = { ...approvedBody, expectedRevision: 2 }
  expectFailure(await second.member.send(decidePath, atLatest), 409, "PERIOD_STALE")
  expectFailure(await second.member.send(competingPath, atLatest), 409, "PERIOD_STALE")
  const rejected = decode(
    timesheet,
    await second.member.send(competingPath, {
      ...atLatest,
      decision: "returned",
      reason: "A newer revision supersedes this proposal",
    }),
  )
  assert.equal(rejected.corrections.find((item) => item.id === competing.id)?.review?.decision, "returned")
  const reapproved = decode(
    timesheet,
    await second.member.send(`${path}/review`, { ...approvedBody, expectedRevision: 2 }),
  )
  const current = decode(csvFile, await admin.send(`${path}/export`, { expectedRevision: 2 }))
  assert.match(current.contents, /"28800000"\r\n$/)
  const lateReview = await restart()
  assert.deepEqual(decode(timesheet, await client(lateReview, staff.token).send(path)), reapproved)
  const audits = await db.owner.query(
    "SELECT action,revision FROM audit_events WHERE target_id=$1 ORDER BY occurred_at",
    [submitted.id],
  )
  assert.deepEqual(
    audits.rows.map(({ action, revision }) => [action, revision]),
    [
      ["timesheet.submitted", 1],
      ["timesheet.approved", 1],
      ["timesheet.exported", 1],
      ["timesheet.exported", 1],
      ["timesheet.approved", 2],
      ["timesheet.exported", 2],
    ],
  )
})

test("TF-03 blocks unclosed, current, and unreconciled periods and preserves spring elapsed hours", async (t) => {
  const { staff, supervisor, location, insertEntry, db } = await fixture(t)
  const path = "/v1/timesheets"
  const input = { locationId: location.id, weekStart: spring.weekStart, expectedRevision: 0 }
  expectFailure(await staff.member.send(path, { ...input, weekStart: "2026-02-30" }), 400, "INVALID_INPUT")
  assert.deepEqual(weekWindow(spring.weekStart, location.zone), {
    from: "2026-03-02T06:00:00Z",
    to: "2026-03-09T05:00:00Z",
  })
  assert.equal(lastClosedWeek(location.zone, new Date("2026-03-12T02:00:00.000Z")), spring.weekStart)
  expectFailure(await staff.member.send(path, { ...input, weekStart: "2099-01-05" }), 409, "PERIOD_IN_PROGRESS")
  expectFailure(await staff.member.send(path, input), 409, "PERIOD_EMPTY")
  const id = await insertEntry(spring.startsAt, null)
  expectFailure(await staff.member.send(path, input), 409, "PERIOD_OPEN_ENTRY")
  await db.owner.query(
    `UPDATE time_entries SET version=2,ended_at=$2,end_captured_at=$2,end_operation_id=$3 WHERE id=$1`,
    [id, spring.endsAt, randomUUID()],
  )

  const capture = decode(
    clockReceipt,
    await staff.member.send("/v1/observations", {
      kind: "clock_in",
      locationId: location.id,
      capturedAt: spring.startsAt,
    }),
  )
  assert.equal(capture.outcome, "awaiting_review")
  expectFailure(await staff.member.send(path, input), 409, "PERIOD_OBSERVATIONS")
  const acknowledge = `/v1/observations/${capture.observation.id}/decision`
  decode(observation, await supervisor.member.send(acknowledge, { reason: "Examined synthetic receipt" }))
  const submitted = decode(timesheet, await staff.member.send(path, input))
  assert.equal(submitted.totalMs, 7 * 3600000)
  const review = `${path}/${submitted.id}/review`
  const lateCapture = decode(
    clockReceipt,
    await staff.member.send("/v1/observations", {
      kind: "clock_out",
      locationId: location.id,
      capturedAt: spring.endsAt,
      dependsOn: randomUUID(),
    }),
  )
  assert.equal(lateCapture.outcome, "awaiting_review")
  expectFailure(
    await supervisor.member.send(review, { expectedRevision: 1, decision: "approved", reason: "Checked" }),
    409,
    "PERIOD_OBSERVATIONS",
  )
  const returned = decode(
    timesheet,
    await supervisor.member.send(review, {
      expectedRevision: 1,
      decision: "returned",
      reason: "Check new captured observation",
    }),
  )
  assert.equal(returned.state, "returned")
  decode(
    observation,
    await supervisor.member.send(`/v1/observations/${lateCapture.observation.id}/decision`, {
      reason: "Reconciled observation",
    }),
  )
  const resubmitted = decode(timesheet, await staff.member.send(path, { ...input, expectedRevision: 1 }))
  assert.equal(resubmitted.revision, 2)
  assert.equal(resubmitted.state, "submitted")
  assert.equal(resubmitted.totalMs, submitted.totalMs)
  const historic = decode(timesheet, await staff.member.send(`${path}/${submitted.id}/revisions/1`))
  assert.equal(historic.state, "returned")
})
