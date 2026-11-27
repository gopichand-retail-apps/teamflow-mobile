import { clockInInput, clockOutInput, decisionInput, observationInput } from "../src/domain/clock.ts"
import { id } from "../src/domain/contracts.ts"
import { acknowledgeObservation } from "./clock-observations.ts"
import { getObservation, ownClock, pendingReview } from "./clock-store.ts"
import { runCommand } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { forbidden, missing } from "./failure.ts"
import { type Actor, requireRole } from "./identity.ts"
import type { RequestData } from "./routes.ts"
import { processPunch } from "./timeclock.ts"
import { parse } from "./validation.ts"

export function clockPath(path: string) {
  return (
    path === "/v1/clock" ||
    path === "/v1/clock/review" ||
    path.startsWith("/v1/time-entries/") ||
    path === "/v1/observations" ||
    path.startsWith("/v1/observations/")
  )
}

export async function clockRoute(tx: Transaction, actor: Actor, request: RequestData) {
  const { method, path, body, correlationId } = request
  if (method === "GET" && path === "/v1/clock") {
    requireRole(actor, "staff")
    return ownClock(tx, actor)
  }
  if (method === "GET" && path === "/v1/clock/review") {
    requireRole(actor, "supervisor")
    return pendingReview(tx, actor)
  }
  if (method !== "POST") throw missing()
  const operationId = parse(id, request.operationId)
  const match = /^\/v1\/observations\/([^/]+)\/decision$/.exec(path)
  if (match) {
    requireRole(actor, "supervisor")
    const observationId = parse(id, match[1])
    const current = await getObservation(tx, actor, observationId)
    if (!current) throw missing()
    if (current.employeeId === actor.memberId) throw forbidden()
    const decision = parse(decisionInput, body)
    return runCommand(tx, actor, { operationId, correlationId, route: path, input: decision }, () =>
      acknowledgeObservation(tx, actor, { current: current.record, reason: decision.reason, correlationId }),
    )
  }

  const scope = { operationId, correlationId }
  if (path === "/v1/observations") {
    return processPunch(tx, actor, { ...scope, punch: parse(observationInput, body), forReview: true })
  }
  if (path === "/v1/time-entries/clock-in") {
    const input = parse(clockInInput, body)
    return processPunch(tx, actor, { ...scope, punch: { ...input, kind: "clock_in" }, forReview: false })
  }
  const close = /^\/v1\/time-entries\/([^/]+)\/clock-out$/.exec(path)
  if (close) {
    const input = parse(clockOutInput, body)
    const punch = { ...input, kind: "clock_out" as const, entryId: parse(id, close[1]) }
    return processPunch(tx, actor, { ...scope, punch, forReview: false })
  }
  throw missing()
}
