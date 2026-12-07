import { useIsFocused } from "@react-navigation/native"
import { useQuery } from "@tanstack/react-query"
import { useCallback, useEffect, useRef, useState } from "react"
import { api, ApiError } from "../../data/api"
import { clockScope, enqueuePunch, queuedPunches, settlePunch } from "../../data/clock-outbox"
import { flushClock } from "../../data/clock-sync"
import { useAccess } from "../../data/session"
import { reconciledClockSnapshot, type Punch } from "../../domain/clock"

export function useClock() {
  const { user, token } = useAccess()
  const focused = useIsFocused()
  const [error, setError] = useState<Error>()
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController | undefined>(undefined)
  const attemptedScope = useRef<string | undefined>(undefined)
  const scopeQuery = useQuery({
    queryKey: ["clock", "scope", user.member.id],
    queryFn: () => clockScope(user),
    staleTime: Infinity,
  })
  const scope = scopeQuery.data
  const local = useQuery({
    queryKey: ["clock", "queue", scope],
    queryFn: () => (scope ? queuedPunches(scope) : []),
    enabled: Boolean(scope),
  })
  const snapshot = useQuery({
    queryKey: ["clock", "snapshot"],
    queryFn: ({ signal }) => api("/v1/clock/reconciled", reconciledClockSnapshot, { token, signal }),
  })

  const reload = local.refetch
  const refresh = snapshot.refetch
  const run = useCallback(
    async (punch?: Punch, online = false) => {
      if (!scope || active.current) return
      const controller = new AbortController()
      active.current = controller
      setBusy(true)
      setError(undefined)
      try {
        const operationId = punch ? await enqueuePunch(scope, punch) : undefined
        await reload()
        if (!punch || online) {
          await flushClock(scope, token, controller.signal, operationId)
          if (!controller.signal.aborted) await refresh()
        }
      } catch (failure) {
        if (!controller.signal.aborted) {
          if (failure instanceof ApiError && failure.status === 401) await refresh()
          else setError(failure instanceof Error ? failure : new ApiError("CLOCK_STORAGE", 0))
        }
      } finally {
        if (!controller.signal.aborted) await reload()
        if (active.current === controller) {
          active.current = undefined
          setBusy(false)
        }
      }
    },
    [reload, refresh, scope, token],
  )

  const rowCount = local.data?.length
  useEffect(() => {
    if (!focused || !scope || rowCount === undefined || attemptedScope.current === scope) return
    attemptedScope.current = scope
    if (rowCount > 0) void run()
  }, [focused, rowCount, run, scope])
  useEffect(() => {
    if (!focused) {
      active.current?.abort()
      attemptedScope.current = undefined
    }
    return () => active.current?.abort()
  }, [focused])

  async function dismiss(operationId: string) {
    if (!scope || busy) return
    try {
      await settlePunch(scope, operationId)
      await reload()
    } catch (failure) {
      setError(failure instanceof Error ? failure : new ApiError("CLOCK_STORAGE", 0))
    }
  }

  return {
    run,
    dismiss,
    busy,
    error: error ?? local.error ?? scopeQuery.error,
    snapshot,
    pending: local.data,
    deviceReady: Boolean(scope && local.isSuccess),
  }
}
