import { z } from "zod"

/**
 * Connected sign-in on the device. Supabase Auth proves who signed in with Google, Microsoft (Azure), Apple or
 * Facebook, using the authorization-code flow with PKCE in the system browser. The app holds only the issuer's public
 * key and its own callback. It never holds a provider secret, and a token proves identity, not permission.
 */
export const providerNames = ["google", "azure", "apple", "facebook"] as const
export type ProviderName = (typeof providerNames)[number]
export type ConnectedConfig = {
  /** The issuer project origin, such as https://abcdefghij.supabase.co. The auth service lives under /auth/v1. */
  issuer: string
  /** The issuer's public (publishable) key. It identifies the project and is not a secret. */
  key: string
  providers: ProviderName[]
  /** The app-specific callback, registered as the Android scheme and in the issuer's redirect allow list. */
  callback: string
}
export type ConnectedInputs = {
  issuer?: string
  key?: string
  providers?: string
  callback?: string
}

const callbackShape = /^([a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){2,}):\/\/auth\/callback$/
const keyShape = /^[A-Za-z0-9._-]{20,500}$/
const pending = 10 * 60_000
const earlyRefreshMs = 2 * 60_000

/**
 * Reads the build inputs. A build either has no connected sign-in or has a complete, valid set. A partial or unsafe
 * set is an error, so a release cannot ship with a button that cannot work or a key that must stay private.
 */
export function parseConnectedSignIn(inputs: ConnectedInputs): ConnectedConfig | undefined {
  const values = Object.values(inputs)
  if (values.every((value) => value === undefined || value === "")) return undefined
  const fail = (): never => {
    throw new Error("Connected sign-in needs an HTTPS issuer, public key, provider list and matching callback.")
  }
  // An origin only: HTTPS, a public dotted host, and no port, path, query or credentials.
  const issuer = inputs.issuer ?? ""
  if (!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(issuer)) fail()
  const key = inputs.key ?? ""
  if (!keyShape.test(key) || /^sb_secret_/.test(key) || serviceRole(key)) fail()
  const list = (inputs.providers ?? "").split(",").map((name) => name.trim())
  const providers = [...new Set(list)] as ProviderName[]
  if (
    !providers.length ||
    providers.length !== list.length ||
    providers.some((name) => !providerNames.includes(name))
  ) {
    fail()
  }
  if (!callbackShape.test(inputs.callback ?? "")) fail()
  return { issuer, key, providers, callback: inputs.callback as string }
}

// The device runtime has no Buffer. A signed key is a JWT, and its role claim says whether it is a service key.
function serviceRole(key: string) {
  const [, payload = ""] = key.split(".")
  try {
    return JSON.parse(atob(payload.replaceAll("-", "+").replaceAll("_", "/"))).role === "service_role"
  } catch {
    return false
  }
}

export const toBase64Url = (base64: string) => base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")

export function authorizeUrl(config: ConnectedConfig, provider: ProviderName, challenge: string) {
  const query = new URLSearchParams({
    provider,
    redirect_to: config.callback,
    code_challenge: challenge,
    code_challenge_method: "s256",
    // Microsoft returns no usable account identifier without the email scope.
    ...(provider === "azure" ? { scopes: "email" } : {}),
  })
  return `${config.issuer}/auth/v1/authorize?${query}`
}

export type CallbackResult =
  | { kind: "ignored" }
  | { kind: "code"; code: string }
  | { kind: "cancelled" }
  | { kind: "failed" }

/**
 * Reads what the browser handed back. Only the app's own callback is considered. A provider refusal or a person
 * pressing cancel at the provider arrives as access_denied. Anything else, or a malformed code, is a failure. The
 * provider's description text is never shown or kept.
 */
export function parseCallback(url: string, config: ConnectedConfig): CallbackResult {
  if (
    url !== config.callback &&
    !url.startsWith(`${config.callback}?`) &&
    !url.startsWith(`${config.callback}#`)
  ) {
    return { kind: "ignored" }
  }
  const rest = url.slice(config.callback.length).replace(/^[?#]/, "")
  const [query = "", fragment = ""] = rest.split("#")
  const params = new URLSearchParams(`${query}&${fragment}`)
  const error = params.get("error") ?? params.get("error_code")
  if (error) return { kind: error === "access_denied" ? "cancelled" : "failed" }
  const code = params.get("code")
  return code && /^[A-Za-z0-9._~-]{8,512}$/.test(code) ? { kind: "code", code } : { kind: "failed" }
}

export type ConnectedSession = { v: 1; access: string; refresh: string; expiresAt: number }
const tokenBody = z.object({
  access_token: z.string().min(20).max(4000),
  refresh_token: z.string().min(1).max(500),
  expires_in: z
    .number()
    .int()
    .positive()
    .max(7 * 86400),
})

export function sessionFromTokens(body: unknown, now: number): ConnectedSession | undefined {
  const parsed = tokenBody.safeParse(body)
  return parsed.success
    ? {
        v: 1,
        access: parsed.data.access_token,
        refresh: parsed.data.refresh_token,
        expiresAt: now + parsed.data.expires_in * 1000,
      }
    : undefined
}

/** Reads a stored session. Anything unreadable is treated as no session, so the person simply signs in again. */
export function readStoredSession(raw: string | null): ConnectedSession | undefined {
  if (!raw?.startsWith("{")) return undefined
  try {
    const value = JSON.parse(raw)
    return value?.v === 1 &&
      typeof value.access === "string" &&
      typeof value.refresh === "string" &&
      Number.isFinite(value.expiresAt)
      ? (value as ConnectedSession)
      : undefined
  } catch {
    return undefined
  }
}

export const needsRefresh = (session: ConnectedSession, now: number) => session.expiresAt - now < earlyRefreshMs
export const flowExpired = (startedAt: number, now: number) => now - startedAt > pending || now < startedAt

/** Base64url for random bytes. The device runtime provides btoa but not Buffer. */
export function bytesToBase64Url(bytes: Uint8Array) {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return toBase64Url(btoa(binary))
}
