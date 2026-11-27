import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { clockReceipt, clockSnapshot } from "../src/domain/clock.ts"
import { apiFixture, databaseFixture, decode, enroll, expectFailure, firstBusiness } from "./fixture.ts"

test("TF-02 identifies stale, reversed and overlapping observations against confirmed entries", async (t) => {
  const db = await databaseFixture()
  const api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin } = await firstBusiness(db.owner, api.origin)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const { member } = await enroll(admin, api.origin, "clock-ops", "staff", location.id)
  const capture = { locationId: location.id, capturedAt: new Date().toISOString() }
  const key = randomUUID()
  const opened = decode(
    clockReceipt,
    await member.send("/v1/time-entries/clock-in", { ...capture, reason: "Testing local reconciliation" }, key),
  )
  assert.equal(opened.outcome, "confirmed")
  assert.equal(opened.entry.exceptionReason, "Testing local reconciliation")
  const when = Date.parse(opened.entry.startedAt)
  const after = new Date(when + 60_000).toISOString()
  const before = new Date(when - 60_000).toISOString()
  const out = { kind: "clock_out", locationId: location.id, entryId: opened.entry.id, expectedRevision: 1 }

  for (const [input, expected] of [
    [{ ...out, capturedAt: after }, "offline"],
    [{ ...out, capturedAt: before }, "reversed"],
    [{ ...out, capturedAt: after, entryId: randomUUID() }, "unpaired"],
    [{ kind: "clock_in", locationId: location.id, capturedAt: after }, "overlap"],
    [{ kind: "clock_out", locationId: location.id, capturedAt: after, dependsOn: key }, "offline"],
  ] as const) {
    const result = decode(clockReceipt, await member.send("/v1/observations", input))
    assert.equal(result.outcome, "awaiting_review")
    assert.equal(result.observation.discrepancy, expected)
  }

  const closePath = `/v1/time-entries/${opened.entry.id}/clock-out`
  const close = { ...capture, expectedRevision: 1 }
  await db.owner.query("UPDATE time_entries SET started_at = $2 WHERE id = $1", [opened.entry.id, after])
  expectFailure(await member.send(closePath, close), 409, "CLOCK_TIME_ORDER")
  await db.owner.query("UPDATE time_entries SET started_at = $2 WHERE id = $1", [
    opened.entry.id,
    opened.entry.startedAt,
  ])
  decode(clockReceipt, await member.send(closePath, close))
  const stale = decode(clockReceipt, await member.send("/v1/observations", { ...out, capturedAt: after }))
  assert.equal(stale.outcome, "awaiting_review")
  assert.equal(stale.observation.discrepancy, "stale")

  const futureEnd = new Date(when + 120_000).toISOString()
  await db.owner.query("UPDATE time_entries SET started_at = $2, ended_at = $3 WHERE id = $1", [
    opened.entry.id,
    after,
    futureEnd,
  ])
  expectFailure(
    await member.send("/v1/time-entries/clock-in", { ...capture, reason: "Overlapping server clock" }),
    409,
    "CLOCK_ALREADY_IN",
  )
  const snapshot = decode(clockSnapshot, await member.send("/v1/clock"))
  assert.equal(snapshot.open, null)
  assert.equal(snapshot.entries.length, 1)
  assert.equal(snapshot.observations.length, 6)
  expectFailure(await member.send("/v1/time-entries/no-action", {}), 404, "NOT_FOUND")
})
