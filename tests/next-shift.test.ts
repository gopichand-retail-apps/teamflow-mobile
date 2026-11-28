import assert from "node:assert/strict"
import test from "node:test"
import { inTransaction } from "../server/db.ts"
import { identify } from "../server/identity.ts"
import { nextShift } from "../server/schedule.ts"
import { idResult, shift, shiftPage } from "../src/domain/contracts.ts"
import { scheduleWindow, zonedEditValue } from "../src/domain/time.ts"
import {
  addLocation,
  apiFixture,
  databaseFixture,
  decode,
  enroll,
  expectFailure,
  firstBusiness,
  grant,
} from "./fixture.ts"

test("TF-01 Today finds a published shift beyond thirty canceled agenda rows", async (t) => {
  const db = await databaseFixture()
  const api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin, open } = await firstBusiness(db.owner, api.origin)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const staff = await enroll(admin, api.origin, "today-worker", "staff", location.id)
  const coworker = await enroll(admin, api.origin, "today-coworker", "staff", location.id)
  const manager = await enroll(admin, api.origin, "today-manager", "supervisor", location.id)
  const remoteId = await addLocation(admin, "Separate Today site")
  const remote = await enroll(admin, api.origin, "today-remote", "supervisor", remoteId)
  const employeeId = (await staff.member.me()).member.id
  const { id: locationId, zone } = location
  const now = Date.now()
  const span = (start: number, end: number) => {
    const first = zonedEditValue(new Date(now + start * 3_600_000).toISOString(), zone)
    const last = zonedEditValue(new Date(now + end * 3_600_000).toISOString(), zone)
    return { startLocal: first.local, startOffset: first.offset, endLocal: last.local, endOffset: last.offset }
  }
  async function draftAndPublish(start: number, end: number, employee = employeeId) {
    const draft = decode(
      shift,
      await manager.member.send("/v1/shifts", {
        locationId,
        employeeId: employee,
        ...span(start, end),
      }),
    )
    return decode(shift, await manager.member.send(`/v1/shifts/${draft.id}/publish`, { expectedRevision: 1 }))
  }
  for (let i = 0; i < 30; i++) {
    const published = await draftAndPublish(2, 3)
    decode(shift, await manager.member.send(`/v1/shifts/${published.id}/cancel`, { expectedRevision: 2 }))
  }
  const next = await draftAndPublish(4, 6)
  await draftAndPublish(1, 2, (await coworker.member.me()).member.id)
  const window = scheduleWindow(location.zone, 0, 14)
  const { shifts, nextCursor } = decode(
    shiftPage,
    await staff.member.send(`/v1/shifts?${new URLSearchParams(window)}`),
  )
  assert.equal(shifts.length, 30)
  assert.ok(shifts.every(({ status }) => status === "cancelled"))
  assert.ok(nextCursor)
  const endpoint = "/v1/shifts/next"
  assert.deepEqual(decode(shift.nullable(), await staff.member.send(endpoint)), next)
  assert.equal(decode(shift.nullable(), await remote.member.send(endpoint)), null)
  expectFailure(await admin.send(endpoint), 403, "FORBIDDEN")
  expectFailure(await open.send(endpoint), 401, "UNAUTHORIZED")
})

test("TF-01 Today uses each authorized store's calendar and the DST-resolved end instant", async (t) => {
  const db = await databaseFixture()
  const pool = db.openApp()
  const api = await apiFixture(db.openApp())
  t.after(async () => {
    await pool.end()
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin } = await firstBusiness(db.owner, api.origin)
  const chicago = (await admin.me()).locations[0]
  assert.ok(chicago)
  const arizona = decode(
    idResult,
    await admin.send("/v1/admin/locations", {
      name: "Arizona Test Store",
      zone: "America/Phoenix",
    }),
  ).id
  const staff = await enroll(admin, api.origin, "dst-worker", "staff", chicago.id)
  const manager = await enroll(admin, api.origin, "dst-manager", "supervisor", chicago.id)
  const employee = (await staff.member.me()).member.id
  await grant(admin, employee, arizona)
  await grant(admin, (await manager.member.me()).member.id, arizona)
  async function publish(locationId: string, startLocal: string, endLocal: string, endOffset?: string) {
    const draft = decode(
      shift,
      await manager.member.send("/v1/shifts", {
        employeeId: employee,
        locationId,
        startLocal,
        endLocal,
        endOffset,
      }),
    )
    return decode(shift, await manager.member.send(`/v1/shifts/${draft.id}/publish`, { expectedRevision: 1 }))
  }
  const overnight = await publish(chicago.id, "2026-10-31T22:00", "2026-11-01T01:30", "-06:00")
  assert.equal(overnight.startsAt, "2026-11-01T03:00:00.000Z")
  assert.equal(overnight.endsAt, "2026-11-01T07:30:00.000Z")
  const asOf = (instant: string) =>
    inTransaction(pool, async (tx) => {
      const actor = await identify(tx, staff.token)
      return nextShift(tx, actor, new Date(instant))
    })
  assert.deepEqual(await asOf("2026-11-01T05:10:00Z"), overnight) // Local date rolled over.
  assert.deepEqual(await asOf("2026-11-01T06:45:00Z"), overnight) // First 1:45 AM precedes second 1:30 AM.
  assert.equal(await asOf("2026-11-01T07:30:00Z"), null)

  const arizonaShift = await publish(arizona, "2026-11-15T00:00", "2026-11-15T00:10")
  const chicagoShift = await publish(chicago.id, "2026-11-15T01:15", "2026-11-15T02:00")
  assert.equal(await asOf("2026-11-01T06:30:00Z").then((record) => record?.id), overnight.id)
  // At 06:30Z on November 2, Chicago is already on November 2 but Phoenix is still on November 1.
  // Phoenix reaches its 14-day boundary first. Its earlier shift becomes eligible at local midnight.
  assert.deepEqual(await asOf("2026-11-02T06:30:00Z"), chicagoShift)
  assert.deepEqual(await asOf("2026-11-02T07:00:00Z"), arizonaShift)
  assert.deepEqual(await asOf("2026-11-15T08:00:00Z"), null)
  assert.equal(arizonaShift.location.zone, "America/Phoenix")
})
