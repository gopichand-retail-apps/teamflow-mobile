import { pendingCompletion, taskReceipt } from "../domain/tasks"
import { api, ApiError } from "./api"
import { queuedDeviceItems, settlePunch } from "./clock-outbox"

const flushes = new Map<string, { signal: AbortSignal; result: Promise<void> }>()

export async function flushTaskQueue(scope: string, token: string, signal: AbortSignal): Promise<void> {
  const active = flushes.get(scope)
  if (active) {
    if (!active.signal.aborted) return active.result
    await active.result.catch(() => undefined)
    return flushTaskQueue(scope, token, signal)
  }
  if (signal.aborted) return
  const result = send(scope, token, signal).finally(() => flushes.delete(scope))
  flushes.set(scope, { signal, result })
  return result
}

async function send(scope: string, token: string, signal: AbortSignal) {
  let refusal: ApiError | undefined
  for (const item of await queuedDeviceItems(scope, pendingCompletion)) {
    if (signal.aborted) return
    if (item.rejected) continue
    const { taskId, completion } = item.value
    try {
      await api(`/v1/tasks/${taskId}/transitions`, taskReceipt, {
        token,
        body: completion,
        operationId: item.operationId,
        signal,
      })
    } catch (error) {
      if (signal.aborted) return
      if (
        !(error instanceof ApiError) ||
        !error.status ||
        error.status === 401 ||
        error.status === 429 ||
        error.status >= 500
      )
        throw error
      await settlePunch(scope, item.operationId, error.code)
      refusal ??= error
      continue
    }
    await settlePunch(scope, item.operationId)
  }
  if (refusal) throw refusal
}
