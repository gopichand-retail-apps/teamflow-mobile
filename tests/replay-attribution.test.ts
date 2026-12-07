import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { clockReceipt } from "../src/domain/clock.ts"
import { decode, enroll } from "./fixture.ts"
import { devicePair, ledgerCounts } from "./offline-fixture.ts"
import { periodFixture } from "./timesheet-fixture.ts"

const awaitingReview = (receipt: ReturnType<typeof clockReceipt.parse>) =>
  receipt.outcome === "awaiting_review" ? receipt.observation.id : ""

/**
 * Invariant: a stored punch belongs to the authenticated employee who sent it, and receipts are kept per employee.
 * An employee who sends another employee's operation keys and punches therefore cannot read, replace or add to the
 * other employee's record, and the first employee's own replay still returns their original receipts.
 * Challenge: employee B sends employee A's exact clock-in and clock-out under A's operation keys.
 * Oracle: the observation table read through a separate owner connection.
 */
test("TF-03 another employee sending the same keys and punches records only their own time", async (t: TestContext) => {
  const { db, api, admin, staff, location, identity } = await periodFixture(t)
  const coworker = await enroll(admin, api.origin, "period-coworker", "staff", location.id)
  const coworkerId = (await coworker.member.me()).member.id
  const offline = ["2026-11-24T19:00:00.000Z", "2026-11-24T22:00:00.000Z"] as const

  const pair = await devicePair(staff.member, location.id, ...offline)
  const stored = async (employee: string) =>
    (
      await db.owner.query<{ kind: string; operation: string; capturedMs: string }>(
        `SELECT kind, operation_id AS operation,
                (EXTRACT(EPOCH FROM captured_at) * 1000)::bigint AS "capturedMs"
           FROM time_observations WHERE employee_id = $1 ORDER BY captured_at`,
        [employee],
      )
    ).rows.map((row) => ({ ...row, capturedMs: Number(row.capturedMs) }))
  const firstEmployeeRows = [
    { kind: "clock_in", operation: pair.inKey, capturedMs: Date.parse(offline[0]) },
    { kind: "clock_out", operation: pair.outKey, capturedMs: Date.parse(offline[1]) },
  ]
  assert.deepEqual(await stored(identity.member.id), firstEmployeeRows)
  assert.deepEqual(await stored(coworkerId), [])

  // The coworker sends the first employee's keys and punches. Each reply is a new record, not the original receipt.
  const sentIn = decode(clockReceipt, await coworker.member.send("/v1/observations", pair.clockIn, pair.inKey))
  const sentOut = decode(clockReceipt, await coworker.member.send("/v1/observations", pair.clockOut, pair.outKey))
  assert.notDeepEqual(sentIn, pair.first)
  assert.notDeepEqual(sentOut, pair.last)
  for (const [sent, original] of [
    [sentIn, pair.first],
    [sentOut, pair.last],
  ] as const) {
    assert.notEqual(awaitingReview(sent), "")
    assert.notEqual(awaitingReview(sent), awaitingReview(original))
  }

  // Each employee owns exactly two rows. The first employee's rows are unchanged and the new rows name the sender.
  assert.deepEqual(await stored(identity.member.id), firstEmployeeRows)
  assert.deepEqual(await stored(coworkerId), firstEmployeeRows)
  const counts = await ledgerCounts(db.owner)
  assert.deepEqual(
    [counts?.observations, counts?.entries, counts?.accepted],
    [4, 0, 0],
    "no payable time was created",
  )

  // The first employee's own replay still returns the original receipts and adds nothing.
  assert.deepEqual((await staff.member.send("/v1/observations", pair.clockIn, pair.inKey)).body, pair.first)
  assert.deepEqual((await staff.member.send("/v1/observations", pair.clockOut, pair.outKey)).body, pair.last)
  assert.deepEqual((await ledgerCounts(db.owner))?.observations, 4)
})
