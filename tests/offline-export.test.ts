import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test, { type TestContext } from "node:test"
import { reconciliationReceipt } from "../src/domain/clock.ts"
import { csvFile, timesheet, weekWindow } from "../src/domain/timesheets.ts"
import { decode, enroll, expectFailure } from "./fixture.ts"
import {
  accept,
  approval,
  csvRows,
  devicePair,
  excludePair,
  hour,
  ledgerCounts,
  storedRevision,
} from "./offline-fixture.ts"
import { periodFixture } from "./timesheet-fixture.ts"

type Fixture = Awaited<ReturnType<typeof periodFixture>>

/**
 * Invariant: payable time is the sum of elapsed instants, never the wall-clock difference in the store's zone.
 * Challenge: a pair that spans a DST change, accepted by a supervisor and exported by the administrator.
 * Oracle: PostgreSQL arithmetic on the stored instants through a separate owner connection.
 */
async function approveAndExport(
  fixture: Fixture,
  week: { weekStart: string; online: [string, string]; offline: [string, string] },
) {
  const { db, admin, staff, supervisor, location, insertEntry } = fixture
  await insertEntry(...week.online)
  const pair = await devicePair(staff.member, location.id, ...week.offline)
  decode(reconciliationReceipt, await supervisor.member.send(pair.path, accept))
  const submitted = decode(
    timesheet,
    await staff.member.send("/v1/timesheets", {
      locationId: location.id,
      weekStart: week.weekStart,
      expectedRevision: 0,
    }),
  )
  const detail = `/v1/timesheets/${submitted.id}`
  const approved = decode(
    timesheet,
    await supervisor.member.send(`${detail}/review`, { ...approval, expectedRevision: 1 }),
  )
  const exportKey = randomUUID()
  const exported = decode(csvFile, await admin.send(`${detail}/export`, { expectedRevision: 1 }, exportKey))
  const stored = await storedRevision(db.owner, submitted.id, 1, location.zone)
  return { pair, submitted, approved, exported, exportKey, detail, stored }
}

function elapsedColumn(contents: string) {
  const [, ...rows] = csvRows(contents)
  return rows.map((row) => Number(row.at(-1)))
}

test("TF-03 five accepted hours export as five hours across the November DST change", async (t: TestContext) => {
  const fixture = await periodFixture(t)
  const { db, admin, staff, supervisor, identity, location } = fixture
  const week = {
    weekStart: "2026-10-26",
    online: ["2026-11-01T01:00:00.000Z", "2026-11-01T03:00:00.000Z"] as [string, string],
    // 00:00 CDT to 02:00 CST on the repeated hour: two wall-clock hours, three elapsed hours.
    offline: ["2026-11-01T05:00:00.000Z", "2026-11-01T08:00:00.000Z"] as [string, string],
  }
  assert.equal(
    Date.parse(weekWindow(week.weekStart, location.zone).to) -
      Date.parse(weekWindow(week.weekStart, location.zone).from),
    169 * hour,
  )
  const { pair, submitted, approved, exported, exportKey, detail, stored } = await approveAndExport(fixture, week)

  // Oracle: the frozen revision holds 2 h + 3 h of elapsed time. The DST interval is 2 h on the wall clock.
  assert.deepEqual(
    stored.lines.map((line) => [line.elapsedMs, line.wallMs]),
    [
      [2 * hour, 2 * hour],
      [3 * hour, 2 * hour],
    ],
  )
  assert.equal(stored.totalMs, 5 * hour)
  assert.equal(submitted.totalMs, 5 * hour)
  assert.equal(approved.state, "approved")
  assert.equal(approved.totalMs, stored.totalMs)
  // The approver is a different person than the employee, recorded by PostgreSQL.
  const review = await db.owner.query<{ reviewer: string; employee: string }>(
    `SELECT r.reviewer_id AS reviewer, t.employee_id AS employee FROM timesheet_reviews r
       JOIN timesheets t ON (t.business_id, t.id) = (r.business_id, r.timesheet_id) WHERE r.revision = 1`,
  )
  assert.equal(review.rows.length, 1)
  assert.equal(review.rows[0]?.employee, identity.member.id)
  assert.notEqual(review.rows[0]?.reviewer, review.rows[0]?.employee)
  assert.equal(review.rows[0]?.reviewer, (await supervisor.member.me()).member.id)

  // Export: filename names the frozen revision and each CSV duration equals the stored elapsed time.
  assert.equal(exported.filename, `teamflow-${week.weekStart}-r1.csv`)
  assert.deepEqual(elapsedColumn(exported.contents), [2 * hour, 3 * hour])
  assert.equal(
    elapsedColumn(exported.contents).reduce((sum, value) => sum + value, 0),
    5 * hour,
    "CSV total must equal the approved total in milliseconds",
  )

  // Self-review and cross-role approval are refused even if the employee also holds a supervisor role.
  await db.owner.query("UPDATE memberships SET role = 'supervisor' WHERE id = $1", [identity.member.id])
  expectFailure(
    await staff.member.send(`${detail}/review`, { ...approval, expectedRevision: 1 }),
    403,
    "FORBIDDEN",
  )
  await db.owner.query("UPDATE memberships SET role = 'staff' WHERE id = $1", [identity.member.id])

  // Replay the delayed punches with their original keys, after acceptance, approval and export.
  const before = await ledgerCounts(db.owner)
  const replayIn = await staff.member.send("/v1/observations", pair.clockIn, pair.inKey)
  const replayOut = await staff.member.send("/v1/observations", pair.clockOut, pair.outKey)
  assert.deepEqual(replayIn.body, pair.first)
  assert.deepEqual(replayOut.body, pair.last)
  assert.deepEqual(await ledgerCounts(db.owner), before)
  const replayed = decode(csvFile, await admin.send(`${detail}/export`, { expectedRevision: 1 }, exportKey))
  assert.deepEqual(replayed, exported)
  assert.deepEqual((await storedRevision(db.owner, submitted.id, 1, location.zone)).totalMs, 5 * hour)

  // A second device resends the same captures under new keys. They surface for review and cannot add time.
  const duplicate = await devicePair(staff.member, location.id, ...week.offline)
  expectFailure(await supervisor.member.send(duplicate.path, accept), 409, "OBSERVATION_OVERLAP")
  decode(reconciliationReceipt, await supervisor.member.send(duplicate.path, excludePair))
  const after = decode(timesheet, await staff.member.send(detail))
  assert.equal(after.revision, 1)
  assert.equal(after.state, "approved")
  assert.equal(after.totalMs, 5 * hour)
  assert.equal((await ledgerCounts(db.owner))?.entries, 2)
  assert.deepEqual(
    decode(csvFile, await admin.send(`${detail}/export`, { expectedRevision: 1 })).contents,
    exported.contents,
  )

  // A genuinely new pair in the same week supersedes revision 1 without changing it.
  const late = await devicePair(staff.member, location.id, "2026-11-02T01:00:00.000Z", "2026-11-02T02:00:00.000Z")
  decode(reconciliationReceipt, await supervisor.member.send(late.path, accept))
  const superseding = decode(timesheet, await staff.member.send(detail))
  assert.equal(superseding.revision, 2)
  assert.equal(superseding.state, "submitted")
  assert.equal(superseding.totalMs, 6 * hour)
  const adminView = decode(timesheet, await admin.send(detail))
  assert.equal(adminView.revision, 1, "the administrator keeps reading the approved revision")
  assert.equal(adminView.totalMs, 5 * hour)
  const frozen = decode(csvFile, await admin.send(`${detail}/export`, { expectedRevision: 1 }))
  assert.deepEqual(frozen, exported)
  expectFailure(await admin.send(`${detail}/export`, { expectedRevision: 2 }), 404, "NOT_FOUND")
})

test("TF-03 four elapsed hours export as four hours across the March DST change", async (t: TestContext) => {
  const fixture = await periodFixture(t)
  const week = {
    weekStart: "2026-03-02",
    online: ["2026-03-03T14:00:00.000Z", "2026-03-03T16:00:00.000Z"] as [string, string],
    // 00:00 CST to 05:00 CDT across the skipped hour: five wall-clock hours, four elapsed hours.
    offline: ["2026-03-08T06:00:00.000Z", "2026-03-08T10:00:00.000Z"] as [string, string],
  }
  const window = weekWindow(week.weekStart, fixture.location.zone)
  assert.equal(Date.parse(window.to) - Date.parse(window.from), 167 * hour)
  const { approved, exported, stored } = await approveAndExport(fixture, week)
  assert.deepEqual(
    stored.lines.map((line) => [line.elapsedMs, line.wallMs]),
    [
      [2 * hour, 2 * hour],
      [4 * hour, 5 * hour],
    ],
  )
  assert.equal(approved.totalMs, 6 * hour)
  assert.deepEqual(elapsedColumn(exported.contents), [2 * hour, 4 * hour])
})

test("TF-03 denies a revoked reviewer on the next read, approval and replay, and a lost site grant on replay", async (t: TestContext) => {
  const fixture = await periodFixture(t)
  const { db, api, admin, staff, supervisor, location, insertEntry } = fixture
  const successor = await enroll(admin, api.origin, "period-successor", "supervisor", location.id)
  const submit = async (weekStart: string) =>
    decode(
      timesheet,
      await staff.member.send("/v1/timesheets", { locationId: location.id, weekStart, expectedRevision: 0 }),
    )
  await insertEntry("2026-11-01T01:00:00.000Z", "2026-11-01T03:00:00.000Z")
  const approvedWeek = await submit("2026-10-26")
  await insertEntry("2026-11-10T14:00:00.000Z", "2026-11-10T16:00:00.000Z")
  const pendingWeek = await submit("2026-11-09")
  const approveKey = randomUUID()
  const approveBody = { ...approval, expectedRevision: 1 }
  const approvedFirst = await supervisor.member.send(
    `/v1/timesheets/${approvedWeek.id}/review`,
    approveBody,
    approveKey,
  )
  assert.equal(approvedFirst.status, 200)
  // This pair belongs to a third, unsubmitted week so accepting it does not supersede either timesheet.
  const pair = await devicePair(staff.member, location.id, "2026-11-17T14:00:00.000Z", "2026-11-17T15:00:00.000Z")
  const acceptKey = randomUUID()
  const acceptedPair = await supervisor.member.send(pair.path, accept, acceptKey)
  assert.equal(acceptedPair.status, 200)
  const reviews = async () =>
    (await db.owner.query<{ n: number }>("SELECT count(*)::int AS n FROM timesheet_reviews")).rows[0]?.n
  const state = async (id: string) => decode(timesheet, await staff.member.send(`/v1/timesheets/${id}`)).state
  assert.equal(await reviews(), 1)

  // Revoke the reviewer. Every later request carrying that session is refused, including exact replays.
  const reviewerId = (await supervisor.member.me()).member.id
  assert.equal((await admin.send(`/v1/admin/memberships/${reviewerId}/revoke`, {})).status, 200)
  expectFailure(await supervisor.member.send(`/v1/timesheets/${pendingWeek.id}`), 401, "UNAUTHORIZED")
  expectFailure(
    await supervisor.member.send(`/v1/timesheets/${pendingWeek.id}/review`, approveBody, randomUUID()),
    401,
    "UNAUTHORIZED",
  )
  expectFailure(
    await supervisor.member.send(`/v1/timesheets/${approvedWeek.id}/review`, approveBody, approveKey),
    401,
    "UNAUTHORIZED",
  )
  expectFailure(await supervisor.member.send(pair.path, accept, acceptKey), 401, "UNAUTHORIZED")
  assert.equal(await reviews(), 1, "a revoked reviewer's retries create no decision")
  assert.equal(await state(pendingWeek.id), "submitted")

  // A reviewer who still holds the grant is unaffected, and approves once.
  const successorKey = randomUUID()
  const pendingBody = { ...approval, expectedRevision: 1 }
  const decided = await successor.member.send(`/v1/timesheets/${pendingWeek.id}/review`, pendingBody, successorKey)
  assert.equal(decided.status, 200)
  assert.equal(await reviews(), 2)

  // Remove the site grant. The session is still valid, but the replay no longer returns the stored receipt.
  await db.owner.query(
    "DELETE FROM location_grants WHERE business_id = $1 AND member_id = $2 AND location_id = $3",
    [(await successor.member.me()).business.id, (await successor.member.me()).member.id, location.id],
  )
  assert.deepEqual((await successor.member.me()).locations, [])
  expectFailure(
    await successor.member.send(`/v1/timesheets/${pendingWeek.id}/review`, pendingBody, successorKey),
    404,
    "NOT_FOUND",
  )
  expectFailure(
    await successor.member.send(`/v1/timesheets/${approvedWeek.id}/review`, approveBody, randomUUID()),
    404,
    "NOT_FOUND",
  )
  assert.equal(await reviews(), 2)
})
