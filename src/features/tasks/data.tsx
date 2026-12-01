import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import { api, ApiError } from "../../data/api"
import { queuedDeviceItems, taskQueueScope } from "../../data/clock-outbox"
import { useAccess } from "../../data/session"
import { flushTaskQueue } from "../../data/task-sync"
import { pendingCompletion, task, taskConflictList, taskList } from "../../domain/tasks"

export const taskPath = (id: string) => `/v1/tasks/${id}`
export const queueKey = (scope?: string) => ["task-queue", scope] as const

export function useTask(id?: string) {
  const { token } = useAccess()
  return useQuery({
    queryKey: ["task", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) => api(taskPath(id as string), task, { token, signal }),
  })
}

export function useTasks() {
  const { token } = useAccess()
  return useQuery({
    queryKey: ["tasks"],
    queryFn: ({ signal }) => api("/v1/tasks", taskList, { token, signal }),
  })
}

export function useTaskConflicts() {
  const { token } = useAccess()
  return useQuery({
    queryKey: ["task-conflicts"],
    queryFn: ({ signal }) => api("/v1/task-conflicts", taskConflictList, { token, signal }),
  })
}

export function useTaskQueue() {
  const { user } = useAccess()
  const scope = useQuery({
    queryKey: ["task-queue-scope", user.business.id, user.member.id],
    enabled: user.member.role === "staff",
    queryFn: () => taskQueueScope(user),
    staleTime: Infinity,
  })
  const entries = useQuery({
    queryKey: queueKey(scope.data),
    enabled: Boolean(scope.data),
    queryFn: async () => {
      try {
        return await queuedDeviceItems(scope.data as string, pendingCompletion)
      } catch {
        throw new ApiError("CLOCK_STORAGE", 0)
      }
    },
  })
  return { scope: scope.data, entries, error: scope.error ?? entries.error }
}

export function refreshTaskDelivery(client: QueryClient, scope: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: queueKey(scope) }),
    client.invalidateQueries({ queryKey: ["tasks"] }),
    client.invalidateQueries({ queryKey: ["task"] }),
    client.invalidateQueries({ queryKey: ["task-conflicts"] }),
  ])
}

export function TaskDelivery() {
  const { token } = useAccess()
  const client = useQueryClient()
  const { scope, entries } = useTaskQueue()
  const ready = entries.data?.some((item) => !item.rejected) ?? false
  useEffect(() => {
    if (!scope || !ready) return
    const controller = new AbortController()
    let failures = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    async function retry(scope: string) {
      try {
        await flushTaskQueue(scope, token, controller.signal)
      } catch {
        // Foreground retry reports the failure. Background delivery backs off.
      }
      if (controller.signal.aborted) return
      await refreshTaskDelivery(client, scope)
      if (controller.signal.aborted) return
      const delay = Math.min(8000 * 2 ** failures++, 45000) + Math.floor(Math.random() * 1500)
      timer = setTimeout(() => void retry(scope), delay)
    }
    void retry(scope)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [client, ready, scope, token])
  return null
}
