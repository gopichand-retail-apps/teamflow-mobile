import { clockReceipt, type Punch } from "../domain/clock"
import { api, ApiError } from "./api"
import { queuedPunches, settlePunch } from "./clock-outbox"

function onlineRequest(punch: Punch) {
  if (punch.kind === "clock_in")
    return {
      path: "/v1/time-entries/clock-in",
      body: { locationId: punch.locationId, capturedAt: punch.capturedAt, reason: punch.reason },
    }
  if ("entryId" in punch)
    return {
      path: `/v1/time-entries/${punch.entryId}/clock-out`,
      body: {
        locationId: punch.locationId,
        capturedAt: punch.capturedAt,
        expectedRevision: punch.expectedRevision,
      },
    }
}

const reviewing = (punch: Punch) => ({ path: "/v1/observations", body: punch })
const flushes = new Map<string, Promise<void>>()

export function flushClock(scope: string, token: string, signal: AbortSignal, onlineId?: string) {
  const previous = flushes.get(scope)
  if (previous) return previous
  const next = deliver(scope, token, signal, onlineId).finally(() => flushes.delete(scope))
  flushes.set(scope, next)
  return next
}

async function deliver(scope: string, token: string, signal: AbortSignal, onlineId?: string) {
  let refusal: ApiError | undefined
  for (const item of await queuedPunches(scope)) {
    if (signal.aborted) return
    if (item.rejected) continue
    const request =
      (item.operationId === onlineId ? onlineRequest(item.punch) : undefined) ?? reviewing(item.punch)
    try {
      await api(request.path, clockReceipt, { token, body: request.body, operationId: item.operationId, signal })
    } catch (error) {
      if (signal.aborted) return
      if (
        !(error instanceof ApiError) ||
        error.status === 0 ||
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
