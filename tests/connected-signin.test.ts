import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import test, { after, type TestContext } from "node:test"
import { meResult, success } from "../src/domain/contracts.ts"
import type { ConnectedConfig, ConnectedSession, ProviderName } from "../src/domain/federation.ts"
import { connectedFixture, linkCode } from "./connected-fixture.ts"
import { disposeDevice, openDevice } from "./device-fixture.ts"
import { client, decode, enroll, expectFailure } from "./fixture.ts"
import { providers } from "./issuer-fixture.ts"

after(disposeDevice)

const callback = "org.example.teamflow://auth/callback"
const flowKey = "teamflow-signin-v1"
const authenticated = (session: ConnectedSession, origin: string) => client(origin, session.access)

async function connectedDevice(t: TestContext, offered: ProviderName[] = [...providers]) {
  const base = await bareDevice(t, offered)
  return { ...base, business: await base.passwordBusiness() }
}

/** The device and the connected API with no business yet, as on the first sign-in of a new deployment. */
async function bareDevice(t: TestContext, offered: ProviderName[] = [...providers], passwords = true) {
  const f = await connectedFixture(t, { passwords })
  const device = await openDevice(t, f.api.origin)
  const { createConnectedAuth } = await import("../src/data/connected-auth.ts")
  const { ApiError } = await import("../src/data/api.ts")
  f.issuer.state.allowedRedirects.add(callback)
  let clock = Date.now()
  const config: ConnectedConfig = {
    issuer: f.issuer.origin,
    key: f.issuer.state.publicKey,
    providers: offered,
    callback,
  }
  const auth = createConnectedAuth(config, { now: () => clock })
  return {
    ...f,
    device,
    auth,
    config,
    ApiError,
    advance: (ms: number) => {
      clock += ms
    },
    /** One full sign-in as a person who has an issuer account. Returns what the app holds afterwards. */
    async signIn(provider: ProviderName, subject: string) {
      f.issuer.state.accounts.add(subject)
      const url = await auth.begin(provider)
      const reply = await auth.finish(f.issuer.browse(url, { subject }))
      assert.equal(reply.kind, "session")
      return reply.kind === "session" ? reply.session : (undefined as never)
    },
  }
}

const sha256Url = (value: string) => createHash("sha256").update(value).digest("base64url")

/**
 * Invariant: the app signs a person in only through the issuer's authorization-code flow with PKCE, to its own
 * callback, and the result proves identity but grants nothing until TeamFlow links it to a membership.
 * Challenge: for each provider, a successful callback, a cancelled one, a closed sign-up, a code taken by another app,
 * a reused or foreign callback, an expired session and a revoked membership. Oracle: the exact requests the issuer
 * received and the rows the API wrote, read independently.
 */
for (const provider of providers) {
  test(`TF7 ${provider}: callback, cancellation, closed sign-up, replay and a code taken by another app`, async (t) => {
    const d = await connectedDevice(t)
    const subject = randomUUID()
    d.issuer.state.accounts.add(subject)

    // The authorize address carries only what the issuer needs, and the verifier stays in the keystore.
    const url = await d.auth.begin(provider)
    const query = new URL(url).searchParams
    assert.equal(new URL(url).origin + new URL(url).pathname, `${d.issuer.origin}/auth/v1/authorize`)
    assert.deepEqual(
      [query.get("provider"), query.get("redirect_to"), query.get("code_challenge_method")],
      [provider, callback, "s256"],
    )
    assert.equal(query.get("scopes"), provider === "azure" ? "email" : null)
    const flow = JSON.parse((await d.device.keystore.get(flowKey)) ?? "{}") as { verifier: string }
    assert.equal(
      query.get("code_challenge"),
      sha256Url(flow.verifier),
      "the challenge is the hash of the stored verifier",
    )
    assert.ok(!url.includes(flow.verifier), "the verifier never appears in the address")
    assert.ok(flow.verifier.length >= 43)

    // A successful callback exchanges the code once and stores nothing but the pending flow's removal.
    const done = await d.auth.finish(d.issuer.browse(url, { subject }))
    assert.equal(done.kind, "session")
    assert.equal(await d.device.keystore.get(flowKey), null, "the pending flow is removed on the callback")
    assert.deepEqual(d.issuer.state.exchanges, [{ grant: "pkce", ok: true }])
    await assert.rejects(
      d.auth.finish(`${callback}?code=code-reused-0001`),
      (error: { code?: string }) => error.code === "SIGN_IN_EXPIRED",
    )

    // Cancelling at the provider is not an error, changes nothing and cannot be replayed.
    const cancelled = await d.auth.begin(provider)
    assert.deepEqual(await d.auth.finish(d.issuer.browse(cancelled, { cancel: true })), { kind: "cancelled" })
    assert.equal(d.issuer.state.exchanges.length, 1, "no token was requested for a cancelled sign-in")

    // The issuer has no account for this person. Sign-up is closed, so no code exists to exchange.
    const closed = await d.auth.begin(provider)
    await assert.rejects(
      d.auth.finish(d.issuer.browse(closed, { stranger: true })),
      (error: { code?: string }) => error.code === "SIGN_IN_FAILED",
    )
    assert.equal(d.issuer.state.exchanges.length, 1)

    // Another app captured the callback code. Without this device's verifier the exchange is refused.
    const first = await d.auth.begin(provider)
    const stolen = d.issuer.browse(first, { subject })
    await d.auth.begin(provider) // the device has since started a new attempt with a new verifier
    await assert.rejects(d.auth.finish(stolen), (error: { code?: string }) => error.code === "SIGN_IN_FAILED")
    assert.deepEqual(d.issuer.state.exchanges.at(-1), { grant: "pkce", ok: false })
    assert.equal(await d.device.keystore.get(flowKey), null)

    // Addresses that are not this app's callback are ignored and consume nothing.
    await d.auth.begin(provider)
    for (const foreign of [
      `https://evil.example/auth/callback?code=code-abcdefgh`,
      "org.example.teamflow://other/path?code=code-abcdefgh",
      "org.example.other://auth/callback?code=code-abcdefgh",
      "org.example.teamflow://auth/callbackx?code=code-abcdefgh",
    ]) {
      assert.deepEqual(await d.auth.finish(foreign), { kind: "ignored" }, foreign)
    }
    assert.notEqual(await d.device.keystore.get(flowKey), null, "an ignored address leaves the attempt pending")
    await d.auth.discard()
    assert.equal(await d.device.keystore.get(flowKey), null)

    // An attempt that was never finished expires.
    await d.auth.begin(provider)
    d.advance(11 * 60_000)
    await assert.rejects(
      d.auth.finish(`${callback}?code=code-abcdefgh`),
      (error: { code?: string }) => error.code === "SIGN_IN_EXPIRED",
    )
  })

  test(`TF7 ${provider}: a verified sign-in is unprovisioned until a link code, then follows the membership`, async (t) => {
    const d = await connectedDevice(t)
    const subject = randomUUID()
    const session = await d.signIn(provider, subject)
    const person = authenticated(session, d.api.origin)

    // The token is valid at the issuer and proves nothing to TeamFlow.
    expectFailure(await person.send("/v1/me"), 403, "NOT_PROVISIONED")
    expectFailure(await person.send("/v1/auth/link", { code: linkCode() }), 400, "INVALID_CODE")

    // The operator names one membership and issues a one-time code. The signed-in person presents it.
    const enrolled = await enroll(d.business.admin, d.api.origin, `${provider}-new`, "staff", d.business.front.id)
    const memberId = (await enrolled.member.me()).member.id
    const code = linkCode()
    assert.equal(
      (await d.business.admin.send(`/v1/admin/memberships/${memberId}/link-codes`, { code })).status,
      200,
    )
    assert.equal((await person.send("/v1/auth/link", { code })).status, 200)
    const me = decode(meResult, await person.send("/v1/me"))
    assert.deepEqual([me.member.id, me.member.role], [memberId, "staff"])
    const link = await d.db.owner.query("SELECT provider FROM identity_links WHERE subject = $1", [subject])
    assert.deepEqual(link.rows, [{ provider }], "the provider the person used is recorded for the operator")
  })

  test(`TF7 ${provider}: an expired access token renews, a rotated or revoked session does not, and revocation wins`, async (t) => {
    const d = await connectedDevice(t)
    const subject = randomUUID()
    const session = await d.signIn(provider, subject)
    const enrolled = await enroll(
      d.business.admin,
      d.api.origin,
      `${provider}-renew`,
      "staff",
      d.business.front.id,
    )
    const memberId = (await enrolled.member.me()).member.id
    const code = linkCode()
    await d.business.admin.send(`/v1/admin/memberships/${memberId}/link-codes`, { code })
    assert.equal((await authenticated(session, d.api.origin).send("/v1/auth/link", { code })).status, 200)

    // A fresh session is kept. Near expiry the app renews it, and the issuer rotates the refresh token.
    assert.equal(await d.auth.renew(session), session)
    d.advance(session.expiresAt - Date.now() - 60_000)
    const renewed = await d.auth.renew(session)
    assert.notEqual(renewed.access, session.access)
    assert.notEqual(renewed.refresh, session.refresh)
    assert.equal(decode(meResult, await authenticated(renewed, d.api.origin).send("/v1/me")).member.id, memberId)
    await assert.rejects(
      d.auth.renew(session),
      (error: { code?: string }) => error.code === "SESSION_EXPIRED",
      "a used refresh token is dead",
    )

    // An access token past its expiry is a plain 401 from the API, whatever the membership.
    const now = Math.floor(Date.now() / 1000)
    const stale = d.issuer.token(subject, { iat: now - 7200, exp: now - 60 })
    expectFailure(await client(d.api.origin, stale).send("/v1/me"), 401, "UNAUTHORIZED")

    // Revoking the membership stops the next read even though the issuer still issues valid tokens.
    assert.equal((await d.business.admin.send(`/v1/admin/memberships/${memberId}/revoke`, {})).status, 200)
    const again = await d.auth.renew({ ...renewed, expiresAt: 0 })
    expectFailure(await authenticated(again, d.api.origin).send("/v1/me"), 401, "UNAUTHORIZED")
    expectFailure(await authenticated(again, d.api.origin).send("/v1/timesheets/page"), 401, "UNAUTHORIZED")

    // Signing out ends the issuer session and does not depend on the issuer being reachable.
    await d.auth.end(again)
    assert.equal(d.issuer.state.logouts, 1)
    const unreachable = (await import("../src/data/connected-auth.ts")).createConnectedAuth({
      ...d.config,
      issuer: "http://127.0.0.1:9",
    })
    await unreachable.end(again)
  })
}

test("TF7 two renewals at the same moment spend the refresh token once", async (t) => {
  const d = await connectedDevice(t)
  const session = await d.signIn("google", randomUUID())
  d.advance(session.expiresAt - Date.now() - 60_000)
  const before = d.issuer.state.exchanges.length
  const [first, second] = await Promise.all([d.auth.renew(session), d.auth.renew(session)])
  assert.equal(first, second, "both callers get the same renewed session")
  assert.deepEqual(d.issuer.state.exchanges.slice(before), [{ grant: "refresh_token", ok: true }])
  // Once finished, the next renewal is a fresh request on the new token and not a replay of the old one.
  assert.equal(await d.auth.renew(first), first)
})

const linkStep = (code: string) => ({ path: "/v1/auth/link", schema: success, body: { code } })

/**
 * Invariant: a verified account becomes access only through a one-time code the operator issued, and a code spent by a
 * reply that never arrived does not strand the person. Oracle: what /v1/me and the link rows say on the server.
 */
test("TF7 a link code connects a verified account once, and entering again settles a lost reply", async (t) => {
  const d = await connectedDevice(t)
  const { provision } = await import("../src/data/connected-auth.ts")
  const { api } = await import("../src/data/api.ts")
  const enter = async (session: ConnectedSession) =>
    void (await api("/v1/me", meResult, { token: session.access }))
  const session = await d.signIn("azure", randomUUID())
  const enrolled = await enroll(d.business.admin, d.api.origin, "lost-reply", "staff", d.business.front.id)
  const memberId = (await enrolled.member.me()).member.id

  // A code nobody issued fails with the server's reason, and the account stays outside.
  await assert.rejects(
    provision(session, linkStep(linkCode()), enter),
    (error: { code?: string }) => error.code === "INVALID_CODE",
  )
  expectFailure(await authenticated(session, d.api.origin).send("/v1/me"), 403, "NOT_PROVISIONED")

  // The server spent the code and made the link, but the device never heard back. Entering again settles it.
  const code = linkCode()
  await d.business.admin.send(`/v1/admin/memberships/${memberId}/link-codes`, { code })
  assert.equal((await authenticated(session, d.api.origin).send("/v1/auth/link", { code })).status, 200)
  await provision(session, linkStep(code), enter)
  assert.equal(decode(meResult, await authenticated(session, d.api.origin).send("/v1/me")).member.id, memberId)

  // Another account cannot ride on that spent code, and it stays unprovisioned.
  const other = await d.signIn("google", randomUUID())
  await assert.rejects(
    provision(other, linkStep(code), enter),
    (error: { code?: string }) => error.code === "INVALID_CODE",
  )
  expectFailure(await authenticated(other, d.api.origin).send("/v1/me"), 403, "NOT_PROVISIONED")
  assert.equal(
    (await d.db.owner.query("SELECT 1 FROM identity_links WHERE member_id = $1", [memberId])).rowCount,
    1,
  )

  // The ordinary path: a fresh code and a fresh account.
  const second = await enroll(d.business.admin, d.api.origin, "ordinary", "staff", d.business.front.id)
  const secondId = (await second.member.me()).member.id
  const fresh = linkCode()
  await d.business.admin.send(`/v1/admin/memberships/${secondId}/link-codes`, { code: fresh })
  await provision(other, linkStep(fresh), enter)
  assert.equal(decode(meResult, await authenticated(other, d.api.origin).send("/v1/me")).member.id, secondId)
})

test("TF7 the first administrator is set up from a verified account and the operator's setup code", async (t) => {
  const d = await bareDevice(t, [...providers], false)
  const { provision } = await import("../src/data/connected-auth.ts")
  const { api } = await import("../src/data/api.ts")
  const enter = async (session: ConnectedSession) =>
    void (await api("/v1/me", meResult, { token: session.access }))
  const subject = randomUUID()
  const session = await d.signIn("facebook", subject)
  const { input } = await d.federatedBusiness(subject)
  const step = (body: unknown) => ({ path: "/v1/auth/bootstrap", schema: success, body })

  // Without the operator's code nothing is created, however the person signed in.
  await assert.rejects(
    provision(session, step({ ...input, code: linkCode() }), enter),
    (error: { code?: string }) => error.code === "INVALID_CODE",
  )
  assert.equal((await d.db.owner.query("SELECT 1 FROM businesses")).rowCount, 0)

  await provision(session, step(input), enter)
  const me = decode(meResult, await authenticated(session, d.api.origin).send("/v1/me"))
  assert.deepEqual([me.member.role, me.business.slug], ["admin", "connected-north"])
  const row = await d.db.owner.query("SELECT provider FROM identity_links WHERE subject = $1", [subject])
  assert.deepEqual(row.rows, [{ provider: "facebook" }])
})

test("TF7 the app offers only configured providers and refuses a provider it was not built with", async (t) => {
  const d = await connectedDevice(t, ["google", "azure"])
  await assert.rejects(d.auth.begin("apple"), (error: { code?: string }) => error.code === "SIGN_IN_FAILED")
  assert.equal(await d.device.keystore.get(flowKey), null, "a refused provider starts no attempt")
  assert.match(await d.auth.begin("azure"), /provider=azure/)
})
