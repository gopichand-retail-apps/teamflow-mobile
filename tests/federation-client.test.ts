import assert from "node:assert/strict"
import test from "node:test"
import {
  authorizeUrl,
  bytesToBase64Url,
  type ConnectedConfig,
  flowExpired,
  needsRefresh,
  parseCallback,
  parseConnectedSignIn,
  providerNames,
  readStoredSession,
  sessionFromTokens,
  toBase64Url,
} from "../src/domain/federation.ts"

// Built from a repeating pattern so no source line looks like a real key to a secret scanner.
const sample = (kind: string) => `sb_${kind}_${"AbCdEfGhIj".repeat(3)}`
const inputs = {
  issuer: "https://abcdefghij.supabase.co",
  key: sample("publishable"),
  providers: "google,azure,apple,facebook",
  callback: "com.example.teamflow://auth/callback",
}
const config = parseConnectedSignIn(inputs) as ConnectedConfig

/**
 * Invariant: a build either offers no connected sign-in or a complete, safe one. A release can never ship a button
 * that cannot work, a callback another app can claim by accident, or a key that must stay private.
 */
test("TF7 a build has either no connected sign-in or a complete, safe set of inputs", () => {
  assert.equal(parseConnectedSignIn({}), undefined)
  assert.equal(parseConnectedSignIn({ issuer: "", key: undefined }), undefined)
  assert.deepEqual(config, {
    issuer: "https://abcdefghij.supabase.co",
    key: inputs.key,
    providers: [...providerNames],
    callback: inputs.callback,
  })
  assert.deepEqual(parseConnectedSignIn({ ...inputs, providers: "azure, google" })?.providers, ["azure", "google"])

  const unsafe: Array<[string, Partial<typeof inputs>]> = [
    ["a partial set", { key: undefined }],
    ["an HTTP issuer", { issuer: "http://abcdefghij.supabase.co" }],
    ["an issuer with a path", { issuer: "https://abcdefghij.supabase.co/auth/v1" }],
    ["an issuer with a port", { issuer: "https://abcdefghij.supabase.co:8443" }],
    ["an issuer with a trailing slash", { issuer: "https://abcdefghij.supabase.co/" }],
    ["an IP issuer", { issuer: "https://10.0.0.5" }],
    ["a service secret key", { key: sample("secret") }],
    ["a service-role token", { key: serviceRoleToken() }],
    ["a short key", { key: "short" }],
    ["no providers", { providers: "" }],
    ["an unknown provider", { providers: "google,twitter" }],
    ["a repeated provider", { providers: "google,google" }],
    ["a web callback", { callback: "https://app.example.com/auth/callback" }],
    ["a single-word scheme", { callback: "teamflow://auth/callback" }],
    ["a callback path other than auth/callback", { callback: "com.example.teamflow://login" }],
    ["a callback with a query", { callback: "com.example.teamflow://auth/callback?x=1" }],
  ]
  for (const [name, change] of unsafe)
    assert.throws(() => parseConnectedSignIn({ ...inputs, ...change }), /Connected sign-in/, name)
  const anonKey = `${toBase64Url(Buffer.from("{}").toString("base64"))}.${toBase64Url(Buffer.from('{"role":"anon"}').toString("base64"))}.signature-part-0123456789`
  assert.equal(
    parseConnectedSignIn({ ...inputs, key: anonKey })?.key,
    anonKey,
    "a public anon token is a public key",
  )
})

test("TF7 the authorize address asks for PKCE, this app's callback and nothing the issuer did not need", () => {
  for (const provider of providerNames) {
    const url = new URL(authorizeUrl(config, provider, "c".repeat(43)))
    assert.equal(`${url.origin}${url.pathname}`, "https://abcdefghij.supabase.co/auth/v1/authorize")
    assert.deepEqual(
      [...url.searchParams.keys()].sort(),
      provider === "azure"
        ? ["code_challenge", "code_challenge_method", "provider", "redirect_to", "scopes"]
        : ["code_challenge", "code_challenge_method", "provider", "redirect_to"],
    )
    assert.equal(url.searchParams.get("redirect_to"), config.callback)
    assert.equal(url.searchParams.get("code_challenge_method"), "s256")
  }
  assert.equal(toBase64Url("a+b/c=="), "a-b_c")
  assert.equal(bytesToBase64Url(new Uint8Array([251, 255, 254])), "-__-")
  assert.equal(bytesToBase64Url(new Uint8Array(48)).length, 64)
})

test("TF7 callbacks are read only from this app's address, as a code, a cancellation or a failure", () => {
  const code = "abcDEF123._~-xyz"
  assert.deepEqual(parseCallback(`${config.callback}?code=${code}`, config), { kind: "code", code })
  assert.deepEqual(parseCallback(`${config.callback}#code=${code}`, config), { kind: "code", code })
  assert.deepEqual(parseCallback(`${config.callback}?error=access_denied&error_description=No`, config), {
    kind: "cancelled",
  })
  assert.deepEqual(parseCallback(`${config.callback}#error=access_denied`, config), { kind: "cancelled" })
  assert.deepEqual(parseCallback(`${config.callback}?error_code=access_denied`, config), { kind: "cancelled" })
  assert.deepEqual(parseCallback(`${config.callback}?error=server_error&error_code=signup_disabled`, config), {
    kind: "failed",
  })
  assert.deepEqual(parseCallback(`${config.callback}?code=${code}&error=server_error`, config), { kind: "failed" })
  for (const bad of ["", "?code=", "?code=short", `?code=${"a".repeat(513)}`, "?code=has space!!", "?other=1"]) {
    assert.deepEqual(parseCallback(`${config.callback}${bad}`, config), { kind: "failed" }, bad)
  }
  for (const foreign of [
    "https://example.com/auth/callback?code=abcdefgh",
    "com.example.teamflow://auth/callbackx?code=abcdefgh",
    "com.example.teamflow://auth/other",
    "com.example.other://auth/callback?code=abcdefgh",
    "",
  ]) {
    assert.deepEqual(parseCallback(foreign, config), { kind: "ignored" }, foreign)
  }
})

test("TF7 stored sessions are read defensively and refresh before they expire", () => {
  const now = Date.parse("2026-12-05T12:00:00Z")
  const session = sessionFromTokens(
    { access_token: "a".repeat(40), refresh_token: "r-1", expires_in: 3600, user: { id: "ignored" } },
    now,
  )
  assert.deepEqual(session, { v: 1, access: "a".repeat(40), refresh: "r-1", expiresAt: now + 3_600_000 })
  for (const bad of [
    undefined,
    {},
    { access_token: "short", refresh_token: "r", expires_in: 3600 },
    { access_token: "a".repeat(40), refresh_token: "", expires_in: 3600 },
    { access_token: "a".repeat(40), refresh_token: "r", expires_in: 0 },
    { access_token: "a".repeat(40), refresh_token: "r", expires_in: 99999999 },
  ]) {
    assert.equal(sessionFromTokens(bad, now), undefined)
  }
  assert.deepEqual(readStoredSession(JSON.stringify(session)), session)
  for (const raw of [
    null,
    "",
    "x".repeat(43),
    "{",
    '{"v":2}',
    '{"v":1,"access":1}',
    '{"v":1,"access":"a","refresh":"r","expiresAt":"x"}',
  ]) {
    assert.equal(readStoredSession(raw), undefined, String(raw))
  }
  assert.ok(session)
  assert.equal(needsRefresh(session, now), false)
  assert.equal(needsRefresh(session, now + 3_600_000 - 119_000), true)
  assert.equal(flowExpired(now, now + 9 * 60_000), false)
  assert.equal(flowExpired(now, now + 11 * 60_000), true)
  assert.equal(flowExpired(now, now - 1), true, "a start time in the future is not trusted")
})

function serviceRoleToken() {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
  return `${part({ alg: "HS256" })}.${part({ role: "service_role" })}.signature-part-0123456789`
}
