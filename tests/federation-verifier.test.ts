import assert from "node:assert/strict"
import test from "node:test"
import { createVerifier, federationSettings, looksLikeJwt, type FederationSettings } from "../server/federation.ts"
import { HttpFailure } from "../server/failure.ts"
import { claimsFor, forgeHmac, makeSigner, signToken, unsigned } from "./issuer-fixture.ts"

const issuer = "https://abcdefghij.supabase.co/auth/v1"
const settings: FederationSettings = {
  issuer,
  audience: "authenticated",
  jwksUrl: `${issuer}/.well-known/jwks.json`,
  role: "authenticated",
}
const hours = 3_600_000
const refused = (error: unknown) =>
  error instanceof HttpFailure && error.status === 401 && error.code === "UNAUTHORIZED"

function published(...signers: ReturnType<typeof makeSigner>[]) {
  const state = { signers, fetches: 0, failing: false }
  return {
    state,
    fetchJwks: async () => {
      state.fetches++
      if (state.failing) throw new Error("issuer unreachable")
      return { keys: state.signers.map((signer) => signer.jwk) }
    },
  }
}

/**
 * Invariant: a token is accepted only if the issuer's current key set signed it for this audience and it has not
 * expired, and the result carries nothing but the issuer, subject and informational provider.
 * Challenge: every way a forged, stale, mis-addressed or non-human token could look valid.
 */
test("TF7 accepts an issuer-signed token and reads only the issuer, subject and provider", async () => {
  for (const alg of ["ES256", "RS256"] as const) {
    const signer = makeSigner(alg)
    const verifier = createVerifier(settings, { fetchJwks: published(signer).fetchJwks })
    const claims = claimsFor(issuer, "user-1", {
      email: "owner@fixture-north.test",
      app_metadata: { provider: "azure", role: "admin" },
      user_metadata: { role: "admin", groups: ["owners"] },
    })
    assert.deepEqual(await verifier.verify(signToken(signer, claims)), {
      issuer,
      subject: "user-1",
      provider: "azure",
    })
    const audienceList = claimsFor(issuer, "user-2", { aud: ["other", "authenticated"] })
    assert.equal((await verifier.verify(signToken(signer, audienceList))).subject, "user-2")
  }
})

test("TF7 refuses every token the issuer did not sign for this audience, now, as a person", async () => {
  const signer = makeSigner("ES256", "primary")
  const stranger = makeSigner("ES256", "primary")
  const weak = makeSigner("RS256", "weak", 1024)
  const verifier = createVerifier(settings, { fetchJwks: published(signer, weak).fetchJwks })
  const sign = (overrides: Record<string, unknown> = {}, header: Record<string, unknown> = {}) =>
    signToken(signer, claimsFor(issuer, "user-1", overrides), header)
  const now = Math.floor(Date.now() / 1000)
  const valid = sign()
  const [head = "", body = "", tail = ""] = valid.split(".")
  const forged = Buffer.from(JSON.stringify({ ...claimsFor(issuer, "user-1"), sub: "someone-else" })).toString(
    "base64url",
  )

  const cases: Record<string, string> = {
    "expired a minute ago": sign({ exp: now - 60 }),
    "not yet valid": sign({ nbf: now + 600 }),
    "issued in the future": sign({ iat: now + 600 }),
    "no expiry": sign({ exp: undefined }),
    "expiry beyond a week": sign({ exp: now + 8 * 24 * 3600 }),
    "wrong issuer": sign({ iss: "https://other.supabase.co/auth/v1" }),
    "wrong audience": sign({ aud: "someone-else" }),
    "no audience": sign({ aud: undefined }),
    "anonymous key role": sign({ role: "anon" }),
    "service key role": sign({ role: "service_role" }),
    "no role": sign({ role: undefined }),
    "anonymous sign-in": sign({ is_anonymous: true }),
    "empty subject": sign({ sub: "" }),
    "subject with a space": sign({ sub: "a b" }),
    "numeric subject": sign({ sub: 12 }),
    "payload changed after signing": `${head}.${forged}.${tail}`,
    "signature removed": `${head}.${body}.`,
    "signed by another holder of the same key id": signToken(stranger, claimsFor(issuer, "user-1")),
    "unknown key id": sign({}, { kid: "rotated-away" }),
    "no key id": sign({}, { kid: undefined }),
    "critical header": sign({}, { crit: ["exp"] }),
    "algorithm none": unsigned(signer, claimsFor(issuer, "user-1")),
    "HMAC keyed with the public key": forgeHmac(signer, claimsFor(issuer, "user-1")),
    "key type does not match the header": sign({}, { alg: "RS256" }),
    "weak RSA key": signToken(weak, claimsFor(issuer, "user-1")),
    "not a token": "not-a-token",
    oversized: `${"a".repeat(1600)}.${body}.${tail}`,
  }
  for (const [name, token] of Object.entries(cases)) {
    await assert.rejects(verifier.verify(token), refused, name)
  }
  assert.equal((await verifier.verify(valid)).subject, "user-1", "the control token still verifies")
  assert.equal(looksLikeJwt(valid), true)
  assert.equal(looksLikeJwt("a".repeat(43)), false)
})

test("TF7 keeps a bounded key cache and drops rotated keys, without letting unknown key ids hammer the issuer", async () => {
  let clock = Date.parse("2026-12-05T12:00:00Z")
  const old = makeSigner("ES256", "old")
  const next = makeSigner("ES256", "next")
  const issuerKeys = published(old)
  const verifier = createVerifier(settings, { fetchJwks: issuerKeys.fetchJwks, now: () => clock })
  const token = (signer: ReturnType<typeof makeSigner>, subject: string) =>
    signToken(
      signer,
      claimsFor(issuer, subject, { iat: Math.floor(clock / 1000), exp: Math.floor(clock / 1000) + 6 * 3600 }),
    )

  assert.equal((await verifier.verify(token(old, "a"))).subject, "a")
  assert.equal(issuerKeys.state.fetches, 1)
  for (let n = 0; n < 5; n++) {
    await assert.rejects(verifier.verify(token(makeSigner("ES256", `random-${n}`), "x")), refused)
  }
  assert.equal(issuerKeys.state.fetches, 1, "unknown key ids inside 30 seconds do not refetch")
  clock += 31_000
  await assert.rejects(verifier.verify(token(makeSigner("ES256", "random-late"), "x")), refused)
  assert.equal(issuerKeys.state.fetches, 2, "a later unknown key id may refetch once")

  // The issuer rotates. A new key is picked up on demand. The retired key stops verifying after the cache refresh.
  issuerKeys.state.signers = [next]
  clock += 31_000
  assert.equal((await verifier.verify(token(next, "b"))).subject, "b")
  assert.equal(issuerKeys.state.fetches, 3)
  await assert.rejects(
    verifier.verify(token(old, "d")),
    refused,
    "a retired key is refused once the set refreshes",
  )
  clock += 11 * 60_000
  assert.equal((await verifier.verify(token(next, "c"))).subject, "c")
  assert.equal(issuerKeys.state.fetches, 4, "the set refreshes after ten minutes even for a known key")

  // An unreachable issuer does not lock everyone out immediately, and does not keep keys forever.
  issuerKeys.state.failing = true
  clock += 11 * 60_000
  assert.equal((await verifier.verify(token(next, "e"))).subject, "e")
  clock += 25 * hours
  await assert.rejects(verifier.verify(token(next, "f")), refused)
})

test("TF7 fails closed when the issuer key set has never loaded, then recovers", async () => {
  let clock = Date.parse("2026-12-05T12:00:00Z")
  const signer = makeSigner()
  const issuerKeys = published(signer)
  issuerKeys.state.failing = true
  const verifier = createVerifier(settings, { fetchJwks: issuerKeys.fetchJwks, now: () => clock })
  const token = () =>
    signToken(
      signer,
      claimsFor(issuer, "u", { iat: Math.floor(clock / 1000), exp: Math.floor(clock / 1000) + 3600 }),
    )
  await assert.rejects(verifier.verify(token()), refused)
  issuerKeys.state.failing = false
  clock += 31_000
  assert.equal((await verifier.verify(token())).subject, "u")
})

test("TF7 ignores unusable published keys and treats a signing-only entry as the only verifier", async () => {
  const signer = makeSigner("ES256", "good")
  const encryption = makeSigner("ES256", "enc")
  const verifier = createVerifier(settings, {
    fetchJwks: async () => ({
      keys: [{ ...encryption.jwk, use: "enc" }, { kty: "oct", kid: "secret", k: "AAAA" }, "junk", signer.jwk],
    }),
  })
  assert.equal((await verifier.verify(signToken(signer, claimsFor(issuer, "u")))).subject, "u")
  await assert.rejects(
    verifier.verify(signToken(encryption, claimsFor(issuer, "u"))),
    refused,
    "a key marked for encryption is not a signing key",
  )
})

test("TF7 issuer settings accept a public HTTPS issuer and refuse anything that could redirect trust", () => {
  const accepted = federationSettings({ TEAMFLOW_FEDERATION_ISSUER: issuer }, { loopbackHttp: false })
  assert.deepEqual(accepted, {
    issuer,
    audience: "authenticated",
    jwksUrl: `${issuer}/.well-known/jwks.json`,
    role: "authenticated",
  })
  const refusedSettings = [
    "http://abcdefghij.supabase.co/auth/v1",
    "https://abcdefghij.supabase.co/auth/v1/",
    "https://abcdefghij.supabase.co:8443/auth/v1",
    "https://10.0.0.5/auth/v1",
    "https://localhost/auth/v1",
    "https://user:pass@abcdefghij.supabase.co/auth/v1",
    "https://abcdefghij.supabase.co/auth/v1?x=1",
    "http://127.0.0.1:5800/auth/v1",
    "",
  ]
  for (const value of refusedSettings) {
    assert.throws(() => federationSettings({ TEAMFLOW_FEDERATION_ISSUER: value }, { loopbackHttp: false }), value)
  }
  assert.equal(
    federationSettings({ TEAMFLOW_FEDERATION_ISSUER: "http://127.0.0.1:5800/auth/v1" }, { loopbackHttp: true })
      .issuer,
    "http://127.0.0.1:5800/auth/v1",
  )
  assert.throws(() =>
    federationSettings(
      { TEAMFLOW_FEDERATION_ISSUER: issuer, TEAMFLOW_FEDERATION_JWKS_URL: "https://elsewhere.example.com/keys" },
      { loopbackHttp: false },
    ),
  )
  assert.throws(() =>
    federationSettings(
      { TEAMFLOW_FEDERATION_ISSUER: issuer, TEAMFLOW_FEDERATION_AUDIENCE: "bad audience!" },
      { loopbackHttp: false },
    ),
  )
})
