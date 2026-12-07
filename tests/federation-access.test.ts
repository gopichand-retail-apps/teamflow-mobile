import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { idResult, meResult, success } from "../src/domain/contracts.ts"
import { connectedFixture, linkCode } from "./connected-fixture.ts"
import { client, decode, enroll, expectFailure } from "./fixture.ts"
import { accept, devicePair } from "./offline-fixture.ts"
import { providers } from "./issuer-fixture.ts"

/**
 * Invariant: signing in at the issuer proves who someone is and grants nothing. A person reaches a membership only
 * through an explicit (issuer, subject) link an operator created or authorised with a one-time code, and each request
 * is checked against the current membership.
 * Challenge: for each provider, a verified token with escalation claims and no link, a code that is reused, a second
 * subject, an expired session and a revoked membership. Oracle: identity_links, memberships and audit rows read over a
 * separate owner connection.
 */
for (const provider of providers) {
  test(`TF7 ${provider}: an unprovisioned first sign-in gets nothing, and a link code attaches one membership only`, async (t) => {
    const f = await connectedFixture(t)
    const business = await f.passwordBusiness()
    const { owner } = f.db
    const counts = async () =>
      (
        await owner.query<{ members: number; links: number; locations: number }>(
          `SELECT (SELECT count(*)::int FROM memberships) AS members, (SELECT count(*)::int FROM identity_links) AS links,
             (SELECT count(*)::int FROM locations) AS locations`,
        )
      ).rows[0]

    // The person has a valid account at the issuer, and the token claims to be an administrator.
    const subject = randomUUID()
    const stranger = f.person(subject, provider)
    const before = await counts()
    expectFailure(await stranger.send("/v1/me"), 403, "NOT_PROVISIONED")
    expectFailure(await stranger.send("/v1/roster"), 403, "NOT_PROVISIONED")
    expectFailure(
      await stranger.send("/v1/admin/locations", { name: "Mine", zone: "UTC" }),
      403,
      "NOT_PROVISIONED",
    )
    expectFailure(await stranger.send("/v1/auth/link", { code: linkCode() }), 400, "INVALID_CODE")
    assert.deepEqual(await counts(), before, "an unprovisioned sign-in created nothing")

    // An operator names one membership and issues a one-time code. The signed-in subject presents it.
    const staff = await f.linkedMember(business, `${provider}-staff`, "staff", provider)
    const me = decode(meResult, await staff.person.send("/v1/me"))
    assert.equal(me.member.role, "staff", "the role comes from the membership, not from the token's admin claims")
    assert.deepEqual(
      me.locations.map((location) => location.id),
      [business.front.id],
      "only the granted location is visible",
    )
    expectFailure(await staff.person.send("/v1/admin/locations", { name: "Mine", zone: "UTC" }), 403, "FORBIDDEN")
    expectFailure(await staff.person.send("/v1/roster"), 403, "FORBIDDEN")
    const { rows } = await owner.query<{ provider: string; issuer: string; member_id: string }>(
      "SELECT provider, issuer, member_id FROM identity_links WHERE subject = $1",
      [staff.subject],
    )
    assert.deepEqual(rows, [{ provider, issuer: f.issuer.issuer, member_id: staff.id }])
    const audited = await owner.query(
      "SELECT 1 FROM audit_events WHERE action = 'identity.link' AND target_id = $1",
      [staff.id],
    )
    assert.equal(audited.rowCount, 1)

    // A spent code is dead, for anyone who presents it.
    expectFailure(await stranger.send("/v1/auth/link", { code: staff.code }), 400, "INVALID_CODE")

    // The same subject was not given a second membership.
    const again = linkCode()
    assert.equal(
      (await business.admin.send(`/v1/admin/memberships/${staff.id}/link-codes`, { code: again })).status,
      200,
    )
    expectFailure(await staff.person.send("/v1/auth/link", { code: again }), 409, "ALREADY_EXISTS")
    expectFailure(await stranger.send("/v1/auth/link", { code: again }), 409, "ALREADY_EXISTS")
    assert.equal((await counts())?.links, (before?.links ?? 0) + 1, "the failed links added no rows")

    // An expired session is a different answer from an unprovisioned one, so the app knows to sign in again.
    const now = Math.floor(Date.now() / 1000)
    const stale = f.person(staff.subject, provider, { iat: now - 7200, exp: now - 60 })
    expectFailure(await stale.send("/v1/me"), 401, "UNAUTHORIZED")
  })
}

test("TF7 a revoked membership or lost site grant is denied on the next read, approval and replay", async (t) => {
  const f = await connectedFixture(t)
  const business = await f.passwordBusiness()
  const worker = await f.linkedMember(business, "kiosk-staff", "staff")
  const reviewer = await f.linkedMember(business, "kiosk-lead", "supervisor")
  const { owner } = f.db

  // Store A is granted. Store B exists but this member was never granted it.
  const pair = await devicePair(
    worker.person,
    business.front.id,
    "2026-10-06T14:00:00.000Z",
    "2026-10-06T16:00:00.000Z",
  )
  expectFailure(
    await worker.person.send(
      "/v1/observations",
      { locationId: business.back.id, kind: "clock_in", capturedAt: "2026-10-07T14:00:00.000Z" },
      randomUUID(),
    ),
    404,
    "NOT_FOUND",
  )
  const resolve = randomUUID()
  assert.equal((await reviewer.person.send(pair.path, accept, resolve)).status, 200)
  assert.equal(
    (await reviewer.person.send(pair.path, accept, resolve)).status,
    200,
    "replay is accepted while granted",
  )

  // The operator removes the reviewer’s grant (owner path). The session is valid, but the replay is refused.
  await owner.query("DELETE FROM location_grants WHERE member_id = $1", [reviewer.id])
  assert.deepEqual(
    decode(meResult, await reviewer.person.send("/v1/me")).locations,
    [],
    "the lost grant is not visible",
  )
  expectFailure(await reviewer.person.send(pair.path, accept, resolve), 404, "NOT_FOUND")

  // Revoking the supervisor stops the next read, the next decision and a replay of the decision already accepted.
  assert.equal((await business.admin.send(`/v1/admin/memberships/${reviewer.id}/revoke`, {})).status, 200)
  expectFailure(await reviewer.person.send("/v1/me"), 401, "UNAUTHORIZED")
  expectFailure(await reviewer.person.send("/v1/timesheets/page"), 401, "UNAUTHORIZED")
  expectFailure(await reviewer.person.send(pair.path, accept, randomUUID()), 401, "UNAUTHORIZED")
  expectFailure(await reviewer.person.send(pair.path, accept, resolve), 401, "UNAUTHORIZED")

  // Revocation at TeamFlow does not depend on the issuer: the token is still valid and still refused.
  const remaining = await owner.query("SELECT count(*)::int AS n FROM identity_links WHERE member_id = $1", [
    reviewer.id,
  ])
  assert.equal(remaining.rows[0]?.n, 1, "the link remains as evidence while access is denied")
})

test("TF7 operators pre-enroll a subject or issue link codes, and every operator action is bounded", async (t) => {
  const f = await connectedFixture(t)
  const business = await f.passwordBusiness()
  const { owner } = f.db
  const subject = randomUUID()
  const input = { subject, handle: "new-hire", name: "New Hire", role: "staff", locationId: business.front.id }
  const key = randomUUID()

  // Pre-enrollment: the person's first call works without any code, and a retried request does not duplicate it.
  const created = decode(idResult, await business.admin.send("/v1/admin/identities", input, key))
  assert.deepEqual(decode(idResult, await business.admin.send("/v1/admin/identities", input, key)), created)
  const hire = f.person(subject, "apple")
  const me = decode(meResult, await hire.send("/v1/me"))
  assert.deepEqual([me.member.id, me.member.role, me.locations.length], [created.id, "staff", 1])
  const stored = await owner.query<{ password_hash: string | null }>(
    "SELECT password_hash FROM memberships WHERE id = $1",
    [created.id],
  )
  assert.equal(stored.rows[0]?.password_hash, null, "a connected member has no TeamFlow password")
  expectFailure(
    await f.person(randomUUID()).send("/v1/auth/sign-in", {
      business: business.input.business,
      handle: "new-hire",
      password: "x".repeat(14),
    }),
    401,
    "INVALID_CREDENTIALS",
  )

  // Collisions and wrong callers are refused.
  expectFailure(
    await business.admin.send("/v1/admin/identities", { ...input, handle: "other" }, randomUUID()),
    409,
    "ALREADY_EXISTS",
  )
  expectFailure(
    await business.admin.send("/v1/admin/identities", { ...input, subject: randomUUID() }, randomUUID()),
    409,
    "ALREADY_EXISTS",
  )
  expectFailure(
    await hire.send("/v1/admin/identities", { ...input, subject: randomUUID(), handle: "x-hire" }, randomUUID()),
    403,
    "FORBIDDEN",
  )
  expectFailure(
    await hire.send(`/v1/admin/memberships/${created.id}/link-codes`, { code: linkCode() }, randomUUID()),
    403,
    "FORBIDDEN",
  )
  expectFailure(
    await business.admin.send(
      "/v1/admin/identities",
      { ...input, role: "admin", subject: randomUUID() },
      randomUUID(),
    ),
    400,
    "INVALID_INPUT",
  )
  expectFailure(
    await business.admin.send("/v1/admin/identities", { ...input, extra: 1, subject: randomUUID() }, randomUUID()),
    400,
    "INVALID_INPUT",
  )
  expectFailure(
    await business.admin.send(
      "/v1/admin/identities",
      { ...input, locationId: randomUUID(), subject: randomUUID(), handle: "y-hire" },
      randomUUID(),
    ),
    404,
    "NOT_FOUND",
  )

  // Link codes: expired, revoked-after-issue, wrong member and a second external identity are all refused.
  const other = await f.linkedMember(business, "second-staff", "staff")
  const code = linkCode()
  assert.equal(
    (await business.admin.send(`/v1/admin/memberships/${created.id}/link-codes`, { code }, randomUUID())).status,
    200,
  )
  expectFailure(await f.person(randomUUID()).send("/v1/auth/link", { code }), 409, "ALREADY_EXISTS")
  const expired = linkCode()
  await business.admin.send(`/v1/admin/memberships/${other.id}/link-codes`, { code: expired }, randomUUID())
  await owner.query("UPDATE link_codes SET expires_at = now() - interval '1 minute'")
  expectFailure(await f.person(randomUUID()).send("/v1/auth/link", { code: expired }), 400, "INVALID_CODE")

  // A code does not outlive its membership: issued, then revoked, then presented.
  const leaving = await enroll(business.admin, f.api.origin, "leaving-staff", "staff", business.front.id)
  const leavingId = (await leaving.member.me()).member.id
  const parting = linkCode()
  const issued = await business.admin.send(
    `/v1/admin/memberships/${leavingId}/link-codes`,
    { code: parting },
    randomUUID(),
  )
  assert.equal(issued.status, 200)
  assert.equal(
    (await business.admin.send(`/v1/admin/memberships/${leavingId}/revoke`, {}, randomUUID())).status,
    200,
  )
  expectFailure(await f.person(randomUUID()).send("/v1/auth/link", { code: parting }), 400, "INVALID_CODE")
  expectFailure(
    await business.admin.send(`/v1/admin/memberships/${leavingId}/link-codes`, { code: linkCode() }, randomUUID()),
    404,
    "NOT_FOUND",
  )
  expectFailure(
    await business.admin.send(
      `/v1/admin/memberships/${randomUUID()}/link-codes`,
      { code: linkCode() },
      randomUUID(),
    ),
    404,
    "NOT_FOUND",
  )

  // Signing out of the issuer needs no TeamFlow session. The logout route only acknowledges a connected caller.
  assert.deepEqual(decode(success, await hire.send("/v1/auth/logout", {}, randomUUID())), { ok: true })
  assert.equal(
    decode(meResult, await hire.send("/v1/me")).member.id,
    created.id,
    "the token is the issuer's to end",
  )
})

test("TF7 a connected-only release closes password enrollment, and only an issuer-verified person can start a business", async (t) => {
  const f = await connectedFixture(t, { passwords: false })
  const { owner } = f.db
  const subject = randomUUID()
  const { admin, input } = await f.federatedBusiness(subject)

  // Password routes are closed, and no session token can be obtained or used.
  expectFailure(
    await f
      .person(randomUUID())
      .send("/v1/auth/sign-in", { business: "connected-north", handle: "owner", password: "x".repeat(14) }),
    404,
    "NOT_FOUND",
  )
  expectFailure(
    await f
      .person(randomUUID())
      .send("/v1/auth/enroll", { code: linkCode(), handle: "x-staff", name: "X", password: "x".repeat(14) }),
    404,
    "NOT_FOUND",
  )
  // Setup needs a verified issuer identity and the operator's setup code, with no password field.
  const open = client(f.api.origin)
  expectFailure(await open.send("/v1/auth/bootstrap", input), 401, "UNAUTHORIZED")
  expectFailure(
    await admin.send("/v1/auth/bootstrap", { ...input, password: "x".repeat(14) }),
    400,
    "INVALID_INPUT",
  )
  expectFailure(await admin.send("/v1/auth/bootstrap", { ...input, code: linkCode() }), 400, "INVALID_CODE")
  assert.equal((await owner.query("SELECT 1 FROM businesses")).rowCount, 0)
  assert.deepEqual(decode(success, await admin.send("/v1/auth/bootstrap", input)), { ok: true })
  expectFailure(await admin.send("/v1/auth/bootstrap", input), 400, "INVALID_CODE")

  const me = decode(meResult, await admin.send("/v1/me"))
  assert.equal(me.member.role, "admin")
  assert.equal(me.business.slug, "connected-north")
  const row = await owner.query<{ password_hash: string | null; subject: string }>(
    "SELECT m.password_hash, l.subject FROM memberships m JOIN identity_links l ON l.member_id = m.id",
  )
  assert.deepEqual(row.rows, [{ password_hash: null, subject }])

  // A stranger with a valid issuer account still gets nothing, and the operator can add people from there.
  const stranger = f.person(randomUUID(), "azure")
  expectFailure(await stranger.send("/v1/me"), 403, "NOT_PROVISIONED")
  const hire = randomUUID()
  const locationId = me.locations[0]?.id ?? ""
  assert.equal(
    (
      await admin.send(
        "/v1/admin/identities",
        { subject: hire, handle: "front-staff", name: "Front Staff", role: "staff", locationId },
        randomUUID(),
      )
    ).status,
    200,
  )
  assert.equal(decode(meResult, await f.person(hire, "facebook").send("/v1/me")).member.role, "staff")
  assert.equal((await owner.query("SELECT 1 FROM memberships")).rowCount, 2)
})
