import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync, getRandomBytesAsync } from "expo-crypto"
import * as SecureStore from "expo-secure-store"
import {
  authorizeUrl,
  bytesToBase64Url,
  type ConnectedConfig,
  type ConnectedSession,
  flowExpired,
  needsRefresh,
  parseCallback,
  type ProviderName,
  sessionFromTokens,
  toBase64Url,
} from "../domain/federation"
import type { z } from "zod"
import { api, ApiError } from "./api"

const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const flowKey = "teamflow-signin-v1"

export type SignInResult =
  | { kind: "ignored" }
  | { kind: "cancelled" }
  | { kind: "session"; session: ConnectedSession }

/**
 * The device half of connected sign-in: PKCE authorization-code flow against the issuer in the system browser.
 * The pending verifier lives in the keystore for one attempt and is removed the moment a callback arrives, so a
 * captured callback code is useless without it and cannot be used twice.
 */
export function createConnectedAuth(config: ConnectedConfig, deps: { now?: () => number } = {}) {
  const now = deps.now ?? Date.now

  async function post(path: string, body: unknown, bearer?: string) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5500)
    try {
      const response = await fetch(`${config.issuer}/auth/v1${path}`, {
        method: "POST",
        redirect: "error",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          apikey: config.key,
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify(body),
      })
      return { status: response.status, body: (await response.json().catch(() => undefined)) as unknown }
    } catch {
      throw new ApiError("NETWORK", 0)
    } finally {
      clearTimeout(timer)
    }
  }

  const renewals = new Map<string, Promise<ConnectedSession>>()
  async function exchange(session: ConnectedSession) {
    const reply = await post("/token?grant_type=refresh_token", { refresh_token: session.refresh })
    if ([400, 401, 403].includes(reply.status)) throw new ApiError("SESSION_EXPIRED", 401)
    const renewed = reply.status === 200 ? sessionFromTokens(reply.body, now()) : undefined
    if (!renewed) throw new ApiError("DEFAULT", reply.status || 503)
    return renewed
  }

  return {
    config,

    /** Starts one attempt. Returns the address to open in the system browser. */
    async begin(provider: ProviderName) {
      if (!config.providers.includes(provider)) throw new ApiError("SIGN_IN_FAILED", 0)
      const verifier = bytesToBase64Url(await getRandomBytesAsync(48))
      const challenge = toBase64Url(
        await digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier, { encoding: CryptoEncoding.BASE64 }),
      )
      await SecureStore.setItemAsync(
        flowKey,
        JSON.stringify({ verifier, provider, startedAt: now() }),
        secureOptions,
      )
      return authorizeUrl(config, provider, challenge)
    },

    /** Handles any address the app is opened with. Only this app's own callback is acted on. */
    async finish(url: string): Promise<SignInResult> {
      const callback = parseCallback(url, config)
      if (callback.kind === "ignored") return { kind: "ignored" }
      const stored = await SecureStore.getItemAsync(flowKey, secureOptions)
      await SecureStore.deleteItemAsync(flowKey, secureOptions)
      const flow = readFlow(stored)
      if (!flow || flowExpired(flow.startedAt, now())) throw new ApiError("SIGN_IN_EXPIRED", 0)
      if (callback.kind === "cancelled") return { kind: "cancelled" }
      if (callback.kind === "failed") throw new ApiError("SIGN_IN_FAILED", 0)
      const reply = await post("/token?grant_type=pkce", {
        auth_code: callback.code,
        code_verifier: flow.verifier,
      })
      const session = reply.status === 200 ? sessionFromTokens(reply.body, now()) : undefined
      if (!session) throw new ApiError("SIGN_IN_FAILED", reply.status)
      return { kind: "session", session }
    },

    /** Abandons an attempt, for example when the person returns without finishing in the browser. */
    discard: () => SecureStore.deleteItemAsync(flowKey, secureOptions),

    /**
     * Returns the session unchanged while it is fresh, and a renewed one when it is close to expiry. The issuer
     * rotates refresh tokens, so callers that ask at the same moment share one request instead of spending it twice.
     */
    renew(session: ConnectedSession): Promise<ConnectedSession> {
      if (!needsRefresh(session, now())) return Promise.resolve(session)
      const running = renewals.get(session.refresh)
      if (running) return running
      const request = exchange(session).finally(() => renewals.delete(session.refresh))
      renewals.set(session.refresh, request)
      return request
    },

    /** Ends the issuer session on this device. Failure to reach the issuer never blocks signing out locally. */
    async end(session: ConnectedSession) {
      await post("/logout?scope=local", {}, session.access).catch(() => undefined)
    },
  }
}

/**
 * A verified sign-in that TeamFlow does not know yet becomes access in one of two operator-controlled ways: a one-time
 * link code for a membership the operator named, or a one-time setup code for the first administrator. The code is
 * spent on the server, so a reply lost on the way back leaves the link made and the code used. Entering again
 * settles that case instead of telling the person their code failed.
 */
export async function provision<T>(
  session: ConnectedSession,
  step: { path: string; schema: z.ZodType<T>; body: unknown },
  enter: (session: ConnectedSession) => Promise<void>,
) {
  try {
    await api(step.path, step.schema, { token: session.access, body: step.body })
  } catch (error) {
    try {
      await enter(session)
    } catch {
      throw error
    }
    return
  }
  await enter(session)
}

function readFlow(stored: string | null) {
  try {
    const value = JSON.parse(stored ?? "")
    return typeof value?.verifier === "string" && Number.isFinite(value.startedAt)
      ? (value as { verifier: string; startedAt: number })
      : undefined
  } catch {
    return undefined
  }
}

export type ConnectedAuth = ReturnType<typeof createConnectedAuth>
