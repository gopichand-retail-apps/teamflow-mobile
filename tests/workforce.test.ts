import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { digest, randomCode } from "../server/credentials.ts"
import { inTransaction } from "../server/db.ts"
import { issueBootstrap } from "../server/identity.ts"
import { sessionResult, shift } from "../src/domain/contracts.ts"
import {
  addLocation,
  apiFixture,
  client,
  databaseFixture,
  decode,
  enroll,
  expectFailure,
  firstBusiness,
  grant,
  testPassword,
  windowQuery,
} from "./fixture.ts"

test("TF-01 publishes an overnight revision, isolates access, and survives PostgreSQL/API reconnection", async (t) => {
  const db = await databaseFixture()

  const api = await apiFixture(db.openApp())
  let closeApi = api.close
  t.after(async () => {
    await closeApi()
    await db.owner.end()
    await db.close()
  })
  const { admin, open, input } = await firstBusiness(db.owner, api.origin)
  const locationId = (await admin.me()).locations[0]?.id
  assert.ok(locationId)
  assert.deepEqual(await admin.send("/v1/roster"), { status: 200, body: [] })
  expectFailure(await open.send("/v1/auth/bootstrap", input), 400, "INVALID_CODE")
  await assert.rejects(inTransaction(db.owner, issueBootstrap), { code: "BOOTSTRAP_COMPLETE" })
  expectFailure(
    await open.send("/v1/auth/sign-in", { business: input.business, handle: "owner", password: "wrong-password" }),
    401,
    "INVALID_CREDENTIALS",
  )
  const secondLocation = await addLocation(admin, "Annex")
  const staff = await enroll(admin, api.origin, "worker", "staff", locationId)
  const other = await enroll(admin, api.origin, "other", "staff", locationId)
  const boss = await enroll(admin, api.origin, "lead", "supervisor", locationId)
  const annexLead = await enroll(admin, api.origin, "annex-lead", "supervisor", secondLocation)
  expectFailure(await open.send("/v1/auth/enroll", staff.input), 400, "INVALID_CODE")
  const employeeId = (await staff.member.me()).member.id
  await grant(admin, employeeId, secondLocation)
  const overnight = { startLocal: "2026-10-31T22:00", endLocal: "2026-11-01T06:00", locationId, employeeId }
  const key = randomUUID()
  const replays = await Promise.all([
    boss.member.send("/v1/shifts", overnight, key),
    boss.member.send("/v1/shifts", overnight, key),
  ])
  const [draft, replay] = replays.map((reply) => decode(shift, reply))
  assert.ok(draft)
  assert.deepEqual(replay, draft)
  assert.equal(draft.startsAt, "2026-11-01T03:00:00.000Z")
  assert.equal(draft.endsAt, "2026-11-01T12:00:00.000Z")
  assert.equal(draft.status, "draft")
  assert.deepEqual(decode(shift, await boss.member.send("/v1/shifts", overnight, key)), draft)
  expectFailure(
    await boss.member.send("/v1/shifts", { ...overnight, endLocal: "2026-11-01T07:00" }, key),
    409,
    "IDEMPOTENCY_CONFLICT",
  )
  assert.deepEqual(await staff.member.shifts(), [])
  expectFailure(await staff.member.send(`/v1/shifts/${draft.id}`), 404, "NOT_FOUND")
  expectFailure(await annexLead.member.send(`/v1/shifts/${draft.id}`), 404, "NOT_FOUND")
  expectFailure(await staff.member.send("/v1/shifts", overnight), 403, "FORBIDDEN")
  expectFailure(await admin.send(`/v1/shifts${windowQuery}`), 403, "FORBIDDEN")
  expectFailure(await open.send(`/v1/shifts/${draft.id}`), 401, "UNAUTHORIZED")
  expectFailure(await admin.send(`/v1/shifts/${draft.id}`), 403, "FORBIDDEN")

  const publishPath = `/v1/shifts/${draft.id}/publish`
  expectFailure(await staff.member.send(publishPath, { expectedRevision: 1 }), 403, "FORBIDDEN")
  const commitKey = randomUUID()
  const published = decode(shift, await boss.member.send(publishPath, { expectedRevision: 1 }, commitKey))
  assert.equal(published.revision, 2)
  assert.deepEqual(
    decode(shift, await boss.member.send(publishPath, { expectedRevision: 1 }, commitKey)),
    published,
  )
  expectFailure(await boss.member.send(publishPath, { expectedRevision: 1 }), 409, "STALE_REVISION")
  expectFailure(await boss.member.send(publishPath, { expectedRevision: 2 }), 409, "INVALID_TRANSITION")
  expectFailure(
    await annexLead.member.send("/v1/shifts", {
      ...overnight,
      locationId: secondLocation,
      employeeId: (await other.member.me()).member.id,
    }),
    404,
    "NOT_FOUND",
  )
  assert.deepEqual(await other.member.shifts(), [])
  expectFailure(await other.member.send(`/v1/shifts/${draft.id}`), 404, "NOT_FOUND")

  const adjacent = decode(
    shift,
    await annexLead.member.send("/v1/shifts", {
      ...overnight,
      locationId: secondLocation,
      startLocal: "2026-11-01T06:00",
      endLocal: "2026-11-01T08:00",
    }),
  )
  assert.equal(
    decode(shift, await annexLead.member.send(`/v1/shifts/${adjacent.id}/publish`, { expectedRevision: 1 }))
      .status,
    "published",
  )
  const overlap = decode(
    shift,
    await annexLead.member.send("/v1/shifts", { ...overnight, locationId: secondLocation }),
  )
  expectFailure(
    await annexLead.member.send(`/v1/shifts/${overlap.id}/publish`, { expectedRevision: 1 }),
    409,
    "SHIFT_OVERLAP",
  )
  assert.equal((await annexLead.member.shift(overlap.id)).revision, 1)

  const updated = decode(
    shift,
    await boss.member.send(`/v1/shifts/${draft.id}/draft`, {
      startLocal: overnight.startLocal,
      endLocal: "2026-11-01T05:00",
      expectedRevision: 2,
    }),
  )
  assert.equal(updated.revision, 3)
  assert.equal((await staff.member.shift(draft.id)).revision, 2)
  const republished = decode(shift, await boss.member.send(publishPath, { expectedRevision: 3 }))
  assert.equal(republished.revision, 4)
  assert.deepEqual(republished.previous, {
    revision: 2,
    status: "published",
    startsAt: published.startsAt,
    endsAt: published.endsAt,
  })

  // Only the test database owner can provision another independent business in this test.
  const foreignCode = randomCode()
  await db.owner.query(
    "INSERT INTO bootstrap_codes (digest, expires_at) VALUES ($1, now() + interval '5 minutes')",
    [digest(foreignCode)],
  )
  const foreign = decode(
    sessionResult,
    await open.send("/v1/auth/bootstrap", {
      ...input,
      business: "fixture-south",
      code: foreignCode,
    }),
  )
  const foreignAdmin = client(api.origin, foreign.token)
  const foreignLocation = (await foreignAdmin.me()).locations[0]?.id
  assert.ok(foreignLocation)
  const foreignStaff = await enroll(foreignAdmin, api.origin, "worker", "staff", foreignLocation)
  assert.deepEqual(await foreignStaff.member.shifts(), [])
  expectFailure(await foreignStaff.member.send(`/v1/shifts/${draft.id}`), 404, "NOT_FOUND")
  expectFailure(await foreignAdmin.send(`/v1/admin/memberships/${employeeId}/revoke`, {}), 404, "NOT_FOUND")

  await closeApi()
  const restarted = await apiFixture(db.openApp())
  closeApi = restarted.close
  const secondLogin = decode(
    sessionResult,
    await client(restarted.origin).send("/v1/auth/sign-in", {
      business: input.business,
      handle: "worker",
      password: testPassword,
    }),
  )
  assert.notEqual(secondLogin.token, staff.token)
  const secondClient = client(restarted.origin, secondLogin.token)
  assert.deepEqual(await secondClient.shift(draft.id), republished)
  const events = await db.owner.query(
    "SELECT action, revision FROM audit_events WHERE target_id = $1 ORDER BY revision",
    [draft.id],
  )
  assert.deepEqual(events.rows, [
    { action: "shift.draft", revision: 1 },
    { action: "shift.published", revision: 2 },
    { action: "shift.draft", revision: 3 },
    { action: "shift.published", revision: 4 },
  ])

  const rebootedBoss = client(restarted.origin, boss.token)
  const cancelled = decode(
    shift,
    await rebootedBoss.send(`/v1/shifts/${draft.id}/cancel`, { expectedRevision: 4 }),
  )
  assert.equal(cancelled.status, "cancelled")
  assert.equal((await secondClient.shift(draft.id)).revision, 5)
  assert.equal((await secondClient.shift(draft.id)).previous?.revision, 4)
  expectFailure(await rebootedBoss.send(publishPath, { expectedRevision: 5 }), 409, "INVALID_TRANSITION")
  const revivedWindow = decode(
    shift,
    await client(restarted.origin, annexLead.token).send(`/v1/shifts/${overlap.id}/publish`, {
      expectedRevision: 1,
    }),
  )
  assert.equal(revivedWindow.status, "published")

  const rebootedAdmin = client(
    restarted.origin,
    decode(
      sessionResult,
      await client(restarted.origin).send("/v1/auth/sign-in", {
        business: input.business,
        handle: "owner",
        password: testPassword,
      }),
    ).token,
  )
  const adminId = (await rebootedAdmin.me()).member.id
  expectFailure(await rebootedAdmin.send(`/v1/admin/memberships/${adminId}/revoke`, {}), 404, "NOT_FOUND")
  assert.equal((await rebootedAdmin.send(`/v1/admin/memberships/${employeeId}/revoke`, {})).status, 200)
  expectFailure(await secondClient.send("/v1/me"), 401, "UNAUTHORIZED")
  expectFailure(await client(restarted.origin, staff.token).send("/v1/me"), 401, "UNAUTHORIZED")
  assert.equal((await rebootedBoss.send("/v1/auth/logout", {})).status, 200)
  expectFailure(await rebootedBoss.send(publishPath, { expectedRevision: 1 }, commitKey), 401, "UNAUTHORIZED")
})

test("TF-01 overlapping publications contend on separate PostgreSQL connections", async (t) => {
  const db = await databaseFixture()
  const api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin, open } = await firstBusiness(db.owner, api.origin)
  const locationId = (await admin.me()).locations[0]?.id
  assert.ok(locationId)
  const secondLocation = await addLocation(admin, "Annex")
  const staff = await enroll(admin, api.origin, "worker", "staff", locationId)
  const boss = await enroll(admin, api.origin, "lead", "supervisor", locationId)
  const employeeId = (await staff.member.me()).member.id
  await grant(admin, employeeId, secondLocation)
  await grant(admin, (await boss.member.me()).member.id, secondLocation)
  const base = { startLocal: "2026-11-02T22:00", endLocal: "2026-11-03T06:00", locationId, employeeId }
  const ids = []
  for (const location of [locationId, secondLocation]) {
    ids.push(decode(shift, await boss.member.send("/v1/shifts", { ...base, locationId: location })).id)
  }
  const lock = await db.owner.connect()
  const receipts: Promise<Awaited<ReturnType<typeof open.send>>>[] = []
  try {
    await lock.query("BEGIN")
    await lock.query("SELECT id FROM shifts WHERE id = ANY($1::uuid[]) FOR UPDATE", [ids])
    for (const id of ids) receipts.push(boss.member.send(`/v1/shifts/${id}/publish`, { expectedRevision: 1 }))
    // The loop exits as soon as both writers wait on the held row locks. The bound only covers a loaded machine.
    const deadline = Date.now() + 15_000
    let blocked = 0
    while (Date.now() < deadline && blocked < 2) {
      const pending = await db.owner.query<{ count: number }>(
        `SELECT count(*)::int FROM pg_stat_activity
         WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`,
      )
      blocked = pending.rows[0]?.count ?? 0
      if (blocked < 2) await delay(10)
    }
    assert.equal(blocked, 2)
  } finally {
    await lock.query("ROLLBACK")
    lock.release()
  }
  const results = await Promise.all(receipts)
  const accepted = results.filter((reply) => reply.status === 200)
  const rejected = results.filter((reply) => reply.status !== 200)
  assert.equal(accepted.length, 1)
  assert.equal(rejected.length, 1)
  const refusal = rejected[0]
  assert.ok(refusal)
  expectFailure(refusal, 409, "SHIFT_OVERLAP")
  const visible = await staff.member.shifts()
  assert.equal(visible.length, 1)
  const audit = await db.owner.query("SELECT action FROM audit_events WHERE action = 'shift.published'")
  assert.equal(audit.rowCount, 1)
})
