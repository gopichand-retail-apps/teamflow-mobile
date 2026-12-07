import { createPublicKey, type JsonWebKey, type KeyObject, verify } from "node:crypto"
import { isIP } from "node:net"
import { unauthorized } from "./failure.ts"

/**
 * Connected sign-in. An external issuer (Supabase Auth) proves who is signing in. TeamFlow alone decides what that
 * person may do, so nothing here reads a role, email, domain or profile claim. The verifier returns only the
 * (issuer, subject) pair that the explicit link table maps to one membership.
 */
export type FederationSettings = { issuer: string; audience: string; jwksUrl: string; role: string }
export type VerifiedIdentity = { issuer: string; subject: string; provider: string | null }
export type JwksFetcher = (url: string) => Promise<unknown>
type Environment = Record<string, string | undefined>
type Algorithm = "ES256" | "RS256"
type KnownKey = { key: KeyObject; alg: Algorithm }

const jwtShape = /^[A-Za-z0-9_-]{8,1500}\.[A-Za-z0-9_-]{8,2500}\.[A-Za-z0-9_-]{8,1000}$/
const maxJwksBytes = 65536
const refreshAfterMs = 10 * 60_000
const staleUsableMs = 24 * 60 * 60_000
const retryAfterMs = 30_000
const leewayMs = 5000
const longestLifetimeMs = 7 * 24 * 60 * 60_000

export const looksLikeJwt = (token: string) => jwtShape.test(token)

/** Reads the issuer settings. Release profiles require a public HTTPS issuer; loopback HTTP is for local checks. */
export function federationSettings(env: Environment, options: { loopbackHttp: boolean }): FederationSettings {
  const fail = (): never => {
    throw new Error("Set TEAMFLOW_FEDERATION_ISSUER to the approved issuer URL for the selected environment.")
  }
  let issuer: URL
  try {
    issuer = new URL(env.TEAMFLOW_FEDERATION_ISSUER ?? "")
  } catch {
    return fail()
  }
  if (issuer.href !== env.TEAMFLOW_FEDERATION_ISSUER || issuer.href.endsWith("/")) fail()
  if (issuer.search || issuer.hash || issuer.username) fail()
  const publicHost = !isIP(issuer.hostname) && /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(issuer.hostname)
  const publicHttps = issuer.protocol === "https:" && publicHost && !issuer.port
  const loopbackHttp =
    options.loopbackHttp &&
    issuer.protocol === "http:" &&
    issuer.hostname === "127.0.0.1" &&
    Number(issuer.port) >= 1024
  if (!publicHttps && !loopbackHttp) fail()
  const jwks = new URL(env.TEAMFLOW_FEDERATION_JWKS_URL ?? `${issuer.href}/.well-known/jwks.json`)
  if (jwks.origin !== issuer.origin || jwks.search || jwks.hash || jwks.username) {
    throw new Error("TEAMFLOW_FEDERATION_JWKS_URL must be on the issuer origin.")
  }
  const audience = env.TEAMFLOW_FEDERATION_AUDIENCE ?? "authenticated"
  if (!/^[A-Za-z0-9._:/-]{1,120}$/.test(audience)) throw new Error("Set a valid TEAMFLOW_FEDERATION_AUDIENCE.")
  return { issuer: issuer.href, audience, jwksUrl: jwks.href, role: "authenticated" }
}

export async function fetchJwksDocument(url: string) {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
    headers: { Accept: "application/json" },
  })
  if (!response.ok || !response.body) throw new Error("The issuer key set is unavailable.")
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > maxJwksBytes) throw new Error("The issuer key set is too large.")
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

function importKey(entry: Record<string, unknown>): { kid: string; known: KnownKey } | undefined {
  const { kid, kty, crv, n, alg, use } = entry
  if (typeof kid !== "string" || kid.length > 128 || (use !== undefined && use !== "sig")) return
  try {
    if (kty === "EC" && crv === "P-256" && (alg === undefined || alg === "ES256")) {
      return { kid, known: { alg: "ES256", key: createPublicKey({ key: entry as JsonWebKey, format: "jwk" }) } }
    }
    // Reject RSA keys under 2048 bits so a weak key published by mistake cannot sign accepted tokens.
    if (kty === "RSA" && (alg === undefined || alg === "RS256") && typeof n === "string") {
      if (Buffer.from(n, "base64url").length < 256) return
      return { kid, known: { alg: "RS256", key: createPublicKey({ key: entry as JsonWebKey, format: "jwk" }) } }
    }
  } catch {
    // A malformed entry is ignored. The token is refused when its key is not usable.
  }
}

export function createVerifier(
  settings: FederationSettings,
  deps: { fetchJwks?: JwksFetcher; now?: () => number } = {},
) {
  const fetchJwks = deps.fetchJwks ?? fetchJwksDocument
  const now = deps.now ?? Date.now
  let keys = new Map<string, KnownKey>()
  let loadedAt = Number.NEGATIVE_INFINITY
  let attemptedAt = Number.NEGATIVE_INFINITY
  let loading: Promise<void> | undefined

  async function reload() {
    attemptedAt = now()
    try {
      const document = record(await fetchJwks(settings.jwksUrl))
      const list = Array.isArray(document?.keys) ? document.keys.slice(0, 20) : []
      const next = new Map<string, KnownKey>()
      for (const item of list) {
        const imported = record(item) && importKey(item as Record<string, unknown>)
        if (imported) next.set(imported.kid, imported.known)
      }
      if (next.size) {
        keys = next
        loadedAt = now()
      }
    } catch {
      // Keep serving the last key set for a bounded time. Unknown keys still fail closed.
    }
  }

  async function lookup(kid: string) {
    const fresh = now() - loadedAt < refreshAfterMs
    if (!(fresh && keys.has(kid)) && now() - attemptedAt >= retryAfterMs) {
      loading ??= reload().finally(() => {
        loading = undefined
      })
    }
    await loading
    return now() - loadedAt < staleUsableMs ? keys.get(kid) : undefined
  }

  async function verifyToken(token: string): Promise<VerifiedIdentity> {
    const parts = token.split(".")
    const [headerPart = "", payloadPart = "", signaturePart = ""] = parts
    if (parts.length !== 3 || !looksLikeJwt(token)) throw unauthorized()
    let header: Record<string, unknown> | undefined
    let claims: Record<string, unknown> | undefined
    try {
      header = record(JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8")))
      claims = record(JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")))
    } catch {
      throw unauthorized()
    }
    if (
      !header ||
      !claims ||
      "crit" in header ||
      (header.alg !== "ES256" && header.alg !== "RS256") ||
      typeof header.kid !== "string"
    ) {
      throw unauthorized()
    }
    const known = await lookup(header.kid)
    if (!known || known.alg !== header.alg) throw unauthorized()
    const signed = Buffer.from(`${headerPart}.${payloadPart}`)
    const signature = Buffer.from(signaturePart, "base64url")
    const valid =
      known.alg === "ES256"
        ? signature.length === 64 &&
          verify("sha256", signed, { key: known.key, dsaEncoding: "ieee-p1363" }, signature)
        : verify("sha256", signed, known.key, signature)
    if (!valid) throw unauthorized()

    const { iss, sub, aud, exp, nbf, iat, role, is_anonymous: anonymous } = claims
    const at = now()
    const audiences = typeof aud === "string" ? [aud] : Array.isArray(aud) ? aud : []
    const subject = typeof sub === "string" ? sub : ""
    const app = record(claims.app_metadata)
    const provider =
      typeof app?.provider === "string" && /^[a-z0-9_-]{1,40}$/.test(app.provider) ? app.provider : null
    const between = (value: unknown, ok: (seconds: number) => boolean) =>
      value === undefined || (typeof value === "number" && Number.isFinite(value) && ok(value * 1000))
    if (
      iss !== settings.issuer ||
      !audiences.includes(settings.audience) ||
      typeof exp !== "number" ||
      !Number.isFinite(exp) ||
      exp * 1000 + leewayMs <= at ||
      exp * 1000 - at > longestLifetimeMs ||
      !between(nbf, (ms) => ms <= at + leewayMs) ||
      !between(iat, (ms) => ms <= at + leewayMs) ||
      !/^[\x21-\x7e]{1,128}$/.test(subject) ||
      role !== settings.role ||
      anonymous === true
    ) {
      throw unauthorized()
    }
    return { issuer: settings.issuer, subject, provider }
  }

  return { settings, verify: verifyToken }
}

export type Verifier = ReturnType<typeof createVerifier>
