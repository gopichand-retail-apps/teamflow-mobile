import type { z } from "zod"
import { useCallback, useEffect, useRef, useState } from "react"
import { Linking } from "react-native"
import type { ConnectedSession, ProviderName } from "../domain/federation"
import { ApiError } from "./api"
import { connectedAuth } from "./connected"
import { provision } from "./connected-auth"

type State = {
  waiting: boolean
  cancelled?: boolean
  error?: Error
  /** Verified at the issuer but not provisioned in TeamFlow. Held in memory only, never stored. */
  pending?: ConnectedSession
}

const asError = (error: unknown) => (error instanceof Error ? error : new ApiError("DEFAULT", 500))

/**
 * Owns the browser round trip of connected sign-in. It is mounted for the life of the app, because the callback can
 * arrive while the sign-in screen is not on screen: the app is backgrounded during sign-in and reloads when it returns.
 */
export function useConnectedFlow(signIn: (session: ConnectedSession) => Promise<void>) {
  const [state, setState] = useState<State>({ waiting: false })
  const busy = useRef(false)
  const latest = useRef(signIn)
  latest.current = signIn

  const enter = useCallback(async (session: ConnectedSession) => {
    await latest.current(session)
    setState({ waiting: false })
  }, [])

  const receive = useCallback(
    async (url: string) => {
      if (!connectedAuth || busy.current) return
      busy.current = true
      try {
        const reply = await connectedAuth.finish(url)
        if (reply.kind === "ignored") return
        if (reply.kind === "cancelled") return setState({ waiting: false, cancelled: true })
        try {
          await enter(reply.session)
        } catch (error) {
          setState(
            error instanceof ApiError && error.code === "NOT_PROVISIONED"
              ? { waiting: false, pending: reply.session }
              : { waiting: false, error: asError(error) },
          )
        }
      } catch (error) {
        setState({ waiting: false, error: asError(error) })
      } finally {
        busy.current = false
      }
    },
    [enter],
  )

  useEffect(() => {
    if (!connectedAuth) return
    const subscription = Linking.addEventListener("url", ({ url }) => void receive(url))
    Linking.getInitialURL()
      .then((url) => (url ? receive(url) : undefined))
      .catch(() => undefined)
    return () => subscription.remove()
  }, [receive])

  const begin = useCallback(async (provider: ProviderName) => {
    if (!connectedAuth) return
    setState({ waiting: true })
    try {
      await Linking.openURL(await connectedAuth.begin(provider))
    } catch (error) {
      await connectedAuth.discard().catch(() => undefined)
      setState({ waiting: false, error: error instanceof ApiError ? error : new ApiError("SIGN_IN_FAILED", 0) })
    }
  }, [])

  const cancel = useCallback(async () => {
    await connectedAuth?.discard().catch(() => undefined)
    setState({ waiting: false, cancelled: true })
  }, [])

  /** Leaves an account the operator has not set up, ending its issuer session so another can be chosen. */
  const abandon = useCallback(() => {
    if (connectedAuth && state.pending) void connectedAuth.end(state.pending)
    setState({ waiting: false })
  }, [state.pending])

  const complete = useCallback(
    async <T>(path: string, schema: z.ZodType<T>, body: unknown) => {
      const session = state.pending
      if (session) await provision(session, { path, schema, body }, enter)
    },
    [enter, state.pending],
  )

  return {
    providers: connectedAuth?.config.providers ?? [],
    ...state,
    begin,
    cancel,
    abandon,
    complete,
  }
}

export type ConnectedFlow = ReturnType<typeof useConnectedFlow>
