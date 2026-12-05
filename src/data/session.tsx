import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import * as SecureStore from "expo-secure-store"
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react"
import { AppState } from "react-native"
import { meResult, success, type User } from "../domain/contracts"
import { type ConnectedSession, readStoredSession } from "../domain/federation"
import { api, ApiError } from "./api"
import { connectedAuth } from "./connected"
import { sessionStorageKey } from "./environment"

const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
// An access token is renewed this long before it expires, and a failed renewal is tried again after the retry delay.
const renewLeadMs = 100_000
const renewRetryMs = 30_000

type Access = {
  token: string
  user: User
  refresh: () => Promise<void>
  signOut: (localOnly?: boolean) => Promise<void>
}
const Session = createContext<Access | null>(null)

export function useAccess() {
  const session = useContext(Session)
  if (!session) throw new Error("TeamFlow access provider required")
  return session
}

export function useSession() {
  const [access, setAccess] = useState<Pick<Access, "token" | "user">>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error>()
  const epoch = useRef(0)
  const clearing = useRef<Promise<void> | undefined>(undefined)
  const locked = useRef(false)
  // The issuer session behind `access` in a connected build. It is replaced whenever the access token is renewed.
  const held = useRef<ConnectedSession | undefined>(undefined)
  const signing = useRef(0)

  const clear = useCallback(() => {
    if (clearing.current) return clearing.current
    locked.current = true
    held.current = undefined
    ++epoch.current
    setAccess(undefined)
    setLoading(true)
    const result = SecureStore.deleteItemAsync(sessionStorageKey, secureOptions)
      .then(() => {
        locked.current = false
        setError(undefined)
      })
      .catch(() => {
        const error = new ApiError("SESSION_STORAGE", 500)
        setError(error)
        throw error
      })
      .finally(() => {
        clearing.current = undefined
        setLoading(false)
      })
    clearing.current = result
    return result
  }, [])

  const restore = useCallback(async () => {
    if (locked.current) {
      await clear().catch(() => undefined)
      return
    }
    // Returning from the browser with a sign-in already under way: that sign-in decides what is shown next.
    if (signing.current) return
    const revision = ++epoch.current
    setLoading(true)
    setError(undefined)
    setAccess(undefined)
    try {
      const stored = await SecureStore.getItemAsync(sessionStorageKey, secureOptions)
      if (!stored || revision !== epoch.current) return
      let token = stored
      if (connectedAuth) {
        // A stored value that is not a session of this build is treated as expired, so the person signs in again.
        const session = readStoredSession(stored)
        if (!session) throw new ApiError("SESSION_EXPIRED", 401)
        const live = await connectedAuth.renew(session)
        if (revision !== epoch.current) return
        if (live !== session)
          await SecureStore.setItemAsync(sessionStorageKey, JSON.stringify(live), secureOptions)
        held.current = live
        token = live.access
      }
      const user = await api("/v1/me", meResult, { token })
      if (revision === epoch.current) setAccess({ token, user })
    } catch (error) {
      if (revision !== epoch.current) return
      if (error instanceof ApiError && (error.status === 401 || error.code === "NOT_PROVISIONED")) {
        try {
          await clear()
        } catch {
          /* clear exposes the storage failure */
        }
      } else setError(error instanceof Error ? error : new ApiError("DEFAULT", 500))
    } finally {
      if (revision === epoch.current) setLoading(false)
    }
  }, [clear])

  useEffect(() => {
    void restore()
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void restore()
      if (state === "background") {
        ++epoch.current
        setAccess(undefined)
        setLoading(true)
      }
    })
    return () => {
      listener.remove()
      ++epoch.current
    }
  }, [restore])

  async function signIn(token: string) {
    const revision = ++epoch.current
    const user = await api("/v1/me", meResult, { token })
    if (revision !== epoch.current) return
    await SecureStore.setItemAsync(sessionStorageKey, token, secureOptions)
    if (revision !== epoch.current) return
    setError(undefined)
    setAccess({ token, user })
  }

  /** Enters with an issuer session. TeamFlow still decides: an unlinked or revoked identity gets no access here. */
  async function signInConnected(session: ConnectedSession) {
    ++signing.current
    ++epoch.current
    try {
      const user = await api("/v1/me", meResult, { token: session.access })
      await SecureStore.setItemAsync(sessionStorageKey, JSON.stringify(session), secureOptions)
      held.current = session
      setError(undefined)
      setAccess({ token: session.access, user })
    } finally {
      --signing.current
      setLoading(false)
    }
  }

  // Renews the issuer session shortly before the access token expires, so a long shift never ends on an expired token.
  const renewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const renewHeld = useCallback(async () => {
    const current = held.current
    if (!connectedAuth || !current) return
    const retry = () => {
      clearTimeout(renewTimer.current)
      renewTimer.current = setTimeout(() => void renewHeld(), renewRetryMs)
    }
    try {
      const live = await connectedAuth.renew(current)
      if (held.current !== current) return
      if (live === current) return retry()
      await SecureStore.setItemAsync(sessionStorageKey, JSON.stringify(live), secureOptions)
      if (held.current !== current) return
      held.current = live
      setAccess((value) => value && { ...value, token: live.access })
    } catch (error) {
      if (held.current !== current) return
      if (error instanceof ApiError && error.status === 401) await clear().catch(() => undefined)
      else retry()
    }
  }, [clear])
  const accessToken = access?.token
  useEffect(() => {
    const current = held.current
    if (!connectedAuth || !accessToken || !current) return
    renewTimer.current = setTimeout(
      () => void renewHeld(),
      Math.max(1000, current.expiresAt - Date.now() - renewLeadMs),
    )
    return () => clearTimeout(renewTimer.current)
  }, [accessToken, renewHeld])

  async function signOut(localOnly = false) {
    if (!localOnly && access) {
      try {
        await api("/v1/auth/logout", success, { token: access.token, body: {} })
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 401)) throw error
      }
    }
    // The issuer session ends on this device too. That call never delays or blocks leaving.
    const session = held.current
    if (connectedAuth && session) void connectedAuth.end(session)
    // The two outboxes belong to their authenticated member. Handover removes only the credential.
    await clear()
  }

  async function refresh() {
    if (!access) return
    const revision = epoch.current
    try {
      const user = await api("/v1/me", meResult, { token: access.token })
      if (revision === epoch.current) setAccess({ ...access, user })
    } catch (error) {
      if (revision === epoch.current && error instanceof ApiError && error.status === 401) await clear()
      else throw error
    }
  }

  return {
    access: access && { ...access, refresh, signOut },
    loading,
    error,
    restore,
    signIn,
    signInConnected,
    signOut,
    clear,
  }
}

export function WorkspaceSession({
  access,
  onUnauthorized,
  children,
}: {
  access: Access
  onUnauthorized: () => void
  children: ReactNode
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (error) => {
            if (error instanceof ApiError && error.status === 401) onUnauthorized()
          },
        }),
        defaultOptions: { queries: { retry: false, staleTime: 15_000, gcTime: 0 } },
      }),
  )
  useEffect(() => () => client.clear(), [client])
  return (
    <Session.Provider value={access}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </Session.Provider>
  )
}
