import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test, { type TestContext } from "node:test"
import {
  csvFile,
  type PeriodFilter,
  periodFilters,
  periodListPath,
  periodPage,
  timesheet,
} from "../src/domain/timesheets.ts"
import { decode, expectFailure } from "./fixture.ts"
import { approval } from "./offline-fixture.ts"
import { periodFixture } from "./timesheet-fixture.ts"

// Requests are built by the same function the app uses, so the client and the server stay in agreement.
const page = periodListPath("all")
const filtered = (state: PeriodFilter, cursor?: string) => periodListPath(state, cursor)

test("TF3 the app offers each role only the filters that can list something", () => {
  assert.deepEqual(periodFilters("staff"), ["all", "submitted", "returned", "approved"])
  assert.deepEqual(periodFilters("supervisor"), ["all", "submitted", "returned", "approved"])
  assert.deepEqual(periodFilters("admin"), ["all", "approved"])
  assert.equal(page, "/v1/timesheets/page")
  assert.equal(filtered("returned"), "/v1/timesheets/page?state=returned")
  assert.equal(periodListPath("all", "abc_-9"), "/v1/timesheets/page?cursor=abc_-9")
  assert.equal(filtered("approved", "abc_-9"), "/v1/timesheets/page?state=approved&cursor=abc_-9")
})

/**
 * Invariant: a review filter only chooses which weeks to show. It never changes a week, its revisions, its
 * decision, its audit trail or its export.
 * Challenge: filters on a mixed list of approved, returned and 33 submitted weeks, then a decision made from the
 * filtered view. Oracle: state recomputed in SQL over a separate connection, plus a before/after snapshot.
 */
test("TF3 review filters list one state, page with bound cursors, and never touch an approved week", async (t: TestContext) => {
  const fixture = await periodFixture(t)
  const { db, admin, staff, supervisor, identity, location, insertEntry } = fixture
  const business = identity.business.id
  const submit = async (weekStart: string) =>
    decode(
      timesheet,
      await staff.member.send("/v1/timesheets", { locationId: location.id, weekStart, expectedRevision: 0 }),
    )
  const review = (id: string, body: object, key = randomUUID()) =>
    supervisor.member.send(`/v1/timesheets/${id}/review`, body, key)

  await insertEntry("2026-10-06T14:00:00.000Z", "2026-10-06T16:00:00.000Z")
  await insertEntry("2026-10-13T14:00:00.000Z", "2026-10-13T16:00:00.000Z")
  await insertEntry("2026-10-20T14:00:00.000Z", "2026-10-20T16:00:00.000Z")
  const approvedWeek = await submit("2026-10-05")
  const pendingWeek = await submit("2026-10-12")
  const returnedWeek = await submit("2026-10-19")
  decode(timesheet, await review(approvedWeek.id, { ...approval, expectedRevision: 1 }))
  decode(
    timesheet,
    await review(returnedWeek.id, { decision: "returned", reason: "Missing meal break", expectedRevision: 1 }),
  )

  const fillerEntry = await insertEntry("2024-01-01T13:00:00.000Z", "2024-01-01T14:00:00.000Z")
  const lines = JSON.stringify([
    {
      entryId: fillerEntry,
      startsAt: "2024-01-01T13:00:00.000Z",
      endsAt: "2024-01-01T14:00:00.000Z",
      originalStart: "2024-01-01T13:00:00.000Z",
      originalEnd: "2024-01-01T14:00:00.000Z",
    },
  ])
  await db.owner.query(
    `WITH periods AS (
       INSERT INTO timesheets (business_id,id,employee_id,location_id,week_start,zone,from_at,to_at,current_revision)
       SELECT $1,gen_random_uuid(),$2,$3,week::date,$4,week,week + interval '1 week',1
       FROM generate_series('2024-01-01'::date,'2024-01-01'::date + 31*7,interval '1 week') week
       RETURNING business_id,id
     )
     INSERT INTO timesheet_versions (business_id,timesheet_id,revision,intervals)
     SELECT business_id,id,1,$5 FROM periods`,
    [business, identity.member.id, location.id, location.zone, lines],
  )

  // Oracle: the state of every week's current revision, ordered like the list.
  async function expected(state: string) {
    const { rows } = await db.owner.query<{ id: string }>(
      `SELECT p.id FROM timesheets p
         JOIN timesheet_versions v ON (v.business_id,v.timesheet_id,v.revision) = (p.business_id,p.id,p.current_revision)
         LEFT JOIN timesheet_reviews r ON (r.business_id,r.timesheet_id,r.revision) = (v.business_id,v.timesheet_id,v.revision)
        WHERE coalesce(r.decision,'submitted') = $1 ORDER BY p.week_start DESC, p.id`,
      [state],
    )
    return rows.map((row) => row.id)
  }
  async function read(actor: typeof supervisor.member, state: PeriodFilter) {
    const ids: string[] = []
    const pages: number[] = []
    let cursor: string | undefined
    do {
      const result = decode(periodPage, await actor.send(filtered(state, cursor)))
      for (const period of result.periods) {
        assert.equal(period.state, state, `a ${state} filter returned ${period.state}`)
      }
      ids.push(...result.periods.map((period) => period.id))
      pages.push(result.periods.length)
      cursor = result.nextCursor ?? undefined
    } while (cursor)
    return { ids, pages }
  }

  const exportKey = randomUUID()
  decode(csvFile, await admin.send(`/v1/timesheets/${approvedWeek.id}/export`, { expectedRevision: 1 }, exportKey))
  async function snapshot() {
    const rows = async (table: string) =>
      (await db.owner.query(`SELECT * FROM ${table} WHERE timesheet_id = $1 ORDER BY revision`, [approvedWeek.id]))
        .rows
    return {
      versions: await rows("timesheet_versions"),
      reviews: await rows("timesheet_reviews"),
      audit: (await db.owner.query("SELECT count(*)::int AS n FROM audit_events")).rows[0]?.n,
      detail: decode(timesheet, await supervisor.member.send(`/v1/timesheets/${approvedWeek.id}`)),
      csv: decode(
        csvFile,
        await admin.send(`/v1/timesheets/${approvedWeek.id}/export`, { expectedRevision: 1 }, exportKey),
      ),
    }
  }
  const before = await snapshot()
  assert.equal(before.detail.state, "approved")

  // Each filter returns exactly the weeks the SQL oracle says are in that state, in list order.
  const needs = await read(supervisor.member, "submitted")
  assert.deepEqual(needs.ids, await expected("submitted"))
  assert.equal(needs.ids.length, 33)
  assert.deepEqual(needs.pages, [30, 3])
  assert.ok(needs.ids.includes(pendingWeek.id))
  assert.ok(!needs.ids.includes(approvedWeek.id) && !needs.ids.includes(returnedWeek.id))
  assert.deepEqual((await read(supervisor.member, "approved")).ids, [approvedWeek.id])
  assert.deepEqual((await read(supervisor.member, "returned")).ids, [returnedWeek.id])
  assert.deepEqual((await read(staff.member, "returned")).ids, [returnedWeek.id])
  assert.deepEqual((await read(admin, "approved")).ids, [approvedWeek.id])
  assert.deepEqual((await read(admin, "submitted")).ids, [], "the administrator reads approved revisions only")

  // Without a filter the list is unchanged: all 35 weeks, 30 then 5.
  const everything = decode(periodPage, await supervisor.member.send(page))
  assert.equal(everything.periods.length, 30)
  assert.ok(everything.nextCursor)

  // A cursor belongs to the filter that produced it.
  const firstPage = decode(periodPage, await supervisor.member.send(filtered("submitted")))
  assert.ok(firstPage.nextCursor)
  expectFailure(await supervisor.member.send(filtered("approved", firstPage.nextCursor)), 400, "INVALID_CURSOR")
  expectFailure(await supervisor.member.send(periodListPath("all", firstPage.nextCursor)), 400, "INVALID_CURSOR")
  expectFailure(await supervisor.member.send(filtered("submitted", everything.nextCursor)), 400, "INVALID_CURSOR")

  // Bad filters are rejected, not ignored.
  for (const query of [
    "state=bogus",
    "state=",
    "state=submitted&state=approved",
    "state=submitted&foo=1",
    "State=submitted",
  ]) {
    expectFailure(await supervisor.member.send(`${page}?${query}`), 400, "INVALID_INPUT")
  }

  // Reading through every filter changed nothing about the approved week.
  assert.deepEqual(await snapshot(), before)

  // Deciding a pending week from the filtered view moves only that week.
  decode(timesheet, await review(pendingWeek.id, { ...approval, expectedRevision: 1 }))
  assert.deepEqual((await read(supervisor.member, "approved")).ids, [pendingWeek.id, approvedWeek.id])
  assert.deepEqual((await read(supervisor.member, "submitted")).ids, await expected("submitted"))
  assert.equal((await read(supervisor.member, "submitted")).ids.length, 32)
  const after = await snapshot()
  assert.deepEqual({ ...after, audit: 0 }, { ...before, audit: 0 })
  assert.equal(after.audit, (before.audit ?? 0) + 1, "only the new approval was audited")

  // A revoked reviewer cannot use the filter.
  const reviewerId = (await supervisor.member.me()).member.id
  assert.equal((await admin.send(`/v1/admin/memberships/${reviewerId}/revoke`, {})).status, 200)
  expectFailure(await supervisor.member.send(filtered("submitted")), 401, "UNAUTHORIZED")
})
