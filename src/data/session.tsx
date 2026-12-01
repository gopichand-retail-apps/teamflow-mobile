import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import * as SecureStore from "expo-secure-store"
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react"
import { AppState } from "react-native"
import { meResult, success, type User } from "../domain/contracts"
import { api, ApiError } from "./api"
import { sessionStorageKey } from "./environment"

const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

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

  const clear = useCallback(() => {
    if (clearing.current) return clearing.current
    locked.current = true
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
    const revision = ++epoch.current
    setLoading(true)
    setError(undefined)
    setAccess(undefined)
    try {
      const token = await SecureStore.getItemAsync(sessionStorageKey, secureOptions)
      if (!token || revision !== epoch.current) return
      const user = await api("/v1/me", meResult, { token })
      if (revision === epoch.current) setAccess({ token, user })
    } catch (error) {
      if (revision !== epoch.current) return
      if (error instanceof ApiError && error.status === 401) {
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

  async function signOut(localOnly = false) {
    if (!localOnly && access) {
      try {
        await api("/v1/auth/logout", success, { token: access.token, body: {} })
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 401)) throw error
      }
    }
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

  return { access: access && { ...access, refresh, signOut }, loading, error, restore, signIn, signOut, clear }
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
