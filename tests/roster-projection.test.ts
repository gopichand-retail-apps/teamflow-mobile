import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { meResult, rosterResult } from "../src/domain/contracts.ts"
import { connectedFixture } from "./connected-fixture.ts"
import { decode, enroll, expectFailure } from "./fixture.ts"

const fields = ["handle", "id", "locationId", "name", "revoked", "role"]

/**
 * Invariant: the only roster TeamFlow shows another app or person is the authorized one. It names who may work at a
 * site the reader is granted, with the role TeamFlow holds, and nothing else: no issuer identity, contact detail,
 * credential, pay, time, task or inferred permission. Challenge: a second site the reader has no grant for, another
 * supervisor, an administrator, a revoked member and a subject who is linked in more than one way.
 * Oracle: the exact set of keys and of people returned, compared with what the database says the reader may see.
 */
test("TF8 the roster is the minimal authorized projection and follows grants and revocation", async (t) => {
  const f = await connectedFixture(t)
  const business = await f.passwordBusiness()
  const { owner } = f.db

  // One subject, member M: staff at store A (front) with a grant there and none at store B (back).
  const m = await f.linkedMember(business, "member-m", "staff")
  const lead = await f.linkedMember(business, "lead-a", "supervisor")
  const other = await enroll(business.admin, f.api.origin, "member-b", "staff", business.back.id)
  const otherId = (await other.member.me()).member.id

  // The supervisor sees staff at the site they are granted, with exactly the projected fields.
  const seen = decode(rosterResult, await lead.person.send("/v1/roster"))
  assert.deepEqual(
    seen.map((entry) => [entry.id, entry.locationId, entry.role, entry.revoked]),
    [[m.id, business.front.id, "staff", false]],
    "no one from store B, no supervisor, no administrator",
  )
  const raw = (await lead.person.send("/v1/roster")).body as object[]
  for (const entry of raw) assert.deepEqual(Object.keys(entry).sort(), fields)

  // Nothing in any reply names the issuer identity, a contact detail, a credential or a derived permission.
  const bodies = JSON.stringify([
    raw,
    (await business.admin.send("/v1/roster")).body,
    (await m.person.send("/v1/me")).body,
  ])
  for (const secret of [
    m.subject,
    `${m.subject}@owner.example`,
    "password",
    "digest",
    "issuer",
    "email",
    "provider",
  ]) {
    assert.ok(!bodies.includes(secret), `the projection never carries ${secret}`)
  }

  // The administrator sees every member and every site, with revocation marked, and a staff member sees nothing.
  const everyone = decode(rosterResult, await business.admin.send("/v1/roster"))
  assert.deepEqual(new Set(everyone.map((entry) => entry.id)), new Set([m.id, lead.id, otherId]))
  expectFailure(await m.person.send("/v1/roster"), 403, "FORBIDDEN")

  // M is the same person at every request, with a grant for store A and none for store B.
  const me = decode(meResult, await m.person.send("/v1/me"))
  assert.deepEqual(
    me.locations.map((place) => place.id),
    [business.front.id],
  )
  expectFailure(
    await m.person.send(
      "/v1/observations",
      { locationId: business.back.id, kind: "clock_in", capturedAt: "2026-10-07T14:00:00.000Z" },
      randomUUID(),
    ),
    404,
    "NOT_FOUND",
  )

  // Granting store B changes what the supervisor at store A can see only if the supervisor is granted store B too.
  assert.equal(
    (await business.admin.send(`/v1/admin/memberships/${otherId}/locations`, { locationId: business.front.id }))
      .status,
    200,
  )
  const widened = decode(rosterResult, await lead.person.send("/v1/roster"))
  assert.deepEqual(new Set(widened.map((entry) => entry.id)), new Set([m.id, otherId]))
  assert.deepEqual(
    widened.filter((entry) => entry.id === otherId).map((entry) => entry.locationId),
    [business.front.id],
    "only the shared site is shown, not the other site the member works at",
  )

  // Revocation removes the member from the supervisor's view at once and marks them for the administrator.
  assert.equal((await business.admin.send(`/v1/admin/memberships/${m.id}/revoke`, {})).status, 200)
  const after = decode(rosterResult, await lead.person.send("/v1/roster"))
  assert.ok(!after.some((entry) => entry.id === m.id))
  const marked = decode(rosterResult, await business.admin.send("/v1/roster")).filter((entry) => entry.id === m.id)
  assert.deepEqual(
    marked.map((entry) => entry.revoked),
    [true],
  )
  expectFailure(await m.person.send("/v1/roster"), 401, "UNAUTHORIZED")

  // Oracle: the supervisor's rows are exactly the active staff the database grants at a site the supervisor shares.
  const expected = await owner.query<{ id: string; location_id: string }>(
    `SELECT m.id, g.location_id FROM memberships m
       JOIN location_grants g ON g.member_id = m.id
      WHERE m.role = 'staff' AND m.revoked_at IS NULL
        AND g.location_id IN (SELECT location_id FROM location_grants WHERE member_id = $1)
      ORDER BY m.id, g.location_id`,
    [lead.id],
  )
  const final = decode(rosterResult, await lead.person.send("/v1/roster"))
  assert.deepEqual(
    final.map((entry) => [entry.id, entry.locationId]).sort(),
    expected.rows.map((row) => [row.id, row.location_id]).sort(),
  )
})
