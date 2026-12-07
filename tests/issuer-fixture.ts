import { createServer, type Server } from "node:http"
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  type JsonWebKey,
  type KeyObject,
  randomUUID,
  sign as signBytes,
} from "node:crypto"
import type { AddressInfo } from "node:net"
import type { TestContext } from "node:test"

/**
 * A local stand-in for the issuer (Supabase Auth). It publishes a key set over loopback HTTP and signs tokens with
 * keys it holds, so the server verifies real signatures, expiry and audience. No real account or network is used.
 */
export type Signer = { kid: string; alg: "ES256" | "RS256"; privateKey: KeyObject; jwk: JsonWebKey }

export function makeSigner(
  alg: "ES256" | "RS256" = "ES256",
  kid = `key-${randomUUID().slice(0, 8)}`,
  modulusLength = 2048,
): Signer {
  if (alg === "ES256") {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
    return { kid, alg, privateKey, jwk: { ...publicKey.export({ format: "jwk" }), kid, alg, use: "sig" } }
  }
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength })
  return { kid, alg, privateKey, jwk: { ...publicKey.export({ format: "jwk" }), kid, alg, use: "sig" } }
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")

export function signToken(signer: Signer, claims: Record<string, unknown>, header: Record<string, unknown> = {}) {
  const input = `${encode({ alg: signer.alg, typ: "JWT", kid: signer.kid, ...header })}.${encode(claims)}`
  const signature =
    signer.alg === "ES256"
      ? signBytes("sha256", Buffer.from(input), { key: signer.privateKey, dsaEncoding: "ieee-p1363" })
      : signBytes("sha256", Buffer.from(input), signer.privateKey)
  return `${input}.${signature.toString("base64url")}`
}

/** Algorithm-confusion probe: an HS256 token keyed with the published key text, as a forger without the private key would try. */
export function forgeHmac(signer: Signer, claims: Record<string, unknown>) {
  const input = `${encode({ alg: "HS256", typ: "JWT", kid: signer.kid })}.${encode(claims)}`
  const secret = JSON.stringify(signer.jwk)
  return `${input}.${createHmac("sha256", secret).update(input).digest("base64url")}`
}

export const unsigned = (signer: Signer, claims: Record<string, unknown>) =>
  `${encode({ alg: "none", typ: "JWT", kid: signer.kid })}.${encode(claims)}.${Buffer.from("x".repeat(40)).toString("base64url")}`

export const providers = ["google", "azure", "apple", "facebook"] as const

export function claimsFor(issuer: string, subject: string, overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000)
  return {
    iss: issuer,
    aud: "authenticated",
    sub: subject,
    role: "authenticated",
    iat: now,
    exp: now + 3600,
    email: `${subject}@example.test`,
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: {},
    ...overrides,
  }
}

export type IssuerSettings = {
  external: Record<string, boolean>
  disable_signup: boolean
  mailer_autoconfirm?: boolean
}

export async function issuerFixture(t: TestContext) {
  const state = {
    published: [makeSigner("ES256", "primary")],
    jwksFetches: 0,
    jwksStatus: 200,
    settings: {
      external: { google: true, azure: true, apple: true, facebook: true, email: false, phone: false },
      disable_signup: true,
    } as IssuerSettings,
    settingsRequests: [] as Array<{ apikey: string | undefined }>,
    // Issuer-side accounts. Sign-up is closed, so only these subjects can complete a provider sign-in.
    accounts: new Set<string>(),
    codes: new Map<string, { challenge: string; subject: string; provider: string }>(),
    refresh: new Map<string, { subject: string; provider: string }>(),
    accessSeconds: 3600,
    publicKey: "sb_publishable_fixture_key_0001",
    allowedRedirects: new Set<string>(),
    exchanges: [] as Array<{ grant: string; ok: boolean }>,
    logouts: 0,
  }
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname
    if (path === "/auth/v1/.well-known/jwks.json") {
      state.jwksFetches++
      response.writeHead(state.jwksStatus, { "Content-Type": "application/json" })
      response.end(JSON.stringify({ keys: state.published.map((signer) => signer.jwk) }))
    } else if (path === "/auth/v1/settings") {
      state.settingsRequests.push({ apikey: request.headers.apikey as string | undefined })
      response.writeHead(200, { "Content-Type": "application/json" })
      response.end(JSON.stringify(state.settings))
    } else if (path === "/auth/v1/token" && request.method === "POST") {
      void readBody(request).then((body) => {
        const grant = new URL(request.url ?? "/", "http://127.0.0.1").searchParams.get("grant_type") ?? ""
        const reply = exchange(grant, body, request.headers.apikey as string | undefined)
        state.exchanges.push({ grant, ok: reply.status === 200 })
        response.writeHead(reply.status, { "Content-Type": "application/json" })
        response.end(JSON.stringify(reply.body))
      })
    } else if (path === "/auth/v1/logout" && request.method === "POST") {
      state.logouts++
      response.writeHead(204).end()
    } else {
      response.writeHead(404).end()
    }
  })

  const readBody = async (request: import("node:http").IncomingMessage) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, string>
    } catch {
      return {}
    }
  }
  const mint = (subject: string, provider: string) => {
    const refresh = `refresh-${randomUUID()}`
    state.refresh.set(refresh, { subject, provider })
    const now = Math.floor(Date.now() / 1000)
    return {
      access_token: signToken(
        state.published[0] as Signer,
        claimsFor(`${origin}/auth/v1`, subject, {
          iat: now,
          exp: now + state.accessSeconds,
          app_metadata: { provider, providers: [provider] },
        }),
      ),
      token_type: "bearer",
      expires_in: state.accessSeconds,
      refresh_token: refresh,
      user: { id: subject },
    }
  }
  const exchange = (grant: string, body: Record<string, string>, apikey: string | undefined) => {
    if (apikey !== state.publicKey) return { status: 401, body: { error: "invalid_api_key" } }
    if (grant === "pkce") {
      const pending = state.codes.get(body.auth_code ?? "")
      state.codes.delete(body.auth_code ?? "")
      const proof = createHash("sha256")
        .update(body.code_verifier ?? "")
        .digest("base64url")
      if (!pending || proof !== pending.challenge) return { status: 400, body: { error: "invalid_grant" } }
      return { status: 200, body: mint(pending.subject, pending.provider) }
    }
    if (grant === "refresh_token") {
      const known = state.refresh.get(body.refresh_token ?? "")
      state.refresh.delete(body.refresh_token ?? "")
      return known
        ? { status: 200, body: mint(known.subject, known.provider) }
        : { status: 400, body: { error: "invalid_grant" } }
    }
    return { status: 400, body: { error: "unsupported_grant_type" } }
  }
  /**
   * Plays the browser step: what the issuer does after the person finishes at the provider. It checks the request
   * it was sent and returns the address the system browser would open next.
   */
  const browse = (authorizeUrl: string, person: { subject: string } | { cancel: true } | { stranger: true }) => {
    const url = new URL(authorizeUrl)
    const query = url.searchParams
    const redirect = query.get("redirect_to") ?? ""
    const provider = query.get("provider") ?? ""
    const problems = [
      url.origin !== origin || url.pathname !== "/auth/v1/authorize" ? "wrong endpoint" : "",
      !providers.includes(provider as (typeof providers)[number]) || !state.settings.external[provider]
        ? "provider off"
        : "",
      !state.allowedRedirects.has(redirect) ? "redirect not allowed" : "",
      query.get("code_challenge_method") !== "s256" ? "not s256" : "",
      !/^[A-Za-z0-9_-]{43}$/.test(query.get("code_challenge") ?? "") ? "bad challenge" : "",
    ].filter(Boolean)
    if (problems.length) throw new Error(`The issuer would refuse this request: ${problems.join(", ")}`)
    if ("cancel" in person)
      return `${redirect}?error=access_denied&error_code=access_denied&error_description=cancelled`
    if ("stranger" in person || !state.accounts.has(person.subject)) {
      // Closed sign-up: the provider account has no issuer account, so no code is ever issued.
      return `${redirect}?error=server_error&error_code=signup_disabled`
    }
    const code = `code-${randomUUID()}`
    state.codes.set(code, { challenge: query.get("code_challenge") ?? "", subject: person.subject, provider })
    return `${redirect}?code=${code}`
  }
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const issuer = `${origin}/auth/v1`
  return {
    state,
    browse,
    origin,
    issuer,
    jwksUrl: `${issuer}/.well-known/jwks.json`,
    signer: () => state.published[0] as Signer,
    token: (subject: string, overrides: Record<string, unknown> = {}) =>
      signToken(state.published[0] as Signer, claimsFor(issuer, subject, overrides)),
  }
}
