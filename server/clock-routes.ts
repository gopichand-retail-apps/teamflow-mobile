import {
  clockInInput,
  clockOutInput,
  decisionInput,
  observationInput,
  resolutionInput,
} from "../src/domain/clock.ts"
import { id } from "../src/domain/contracts.ts"
import { reconcileObservation } from "./clock-observations.ts"
import { getObservation, ownClock, pendingReview, reconciliationWorklist } from "./clock-store.ts"
import { runCommand } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { conflict, forbidden, missing } from "./failure.ts"
import { type Actor, requireRole } from "./identity.ts"
import type { RequestData } from "./routes.ts"
import { processPunch } from "./timeclock.ts"
import { parse } from "./validation.ts"

export function clockPath(path: string) {
  return (
    path === "/v1/clock" ||
    path === "/v1/clock/review" ||
    path === "/v1/clock/reconciled" ||
    path === "/v1/clock/reconciliation" ||
    path.startsWith("/v1/time-entries/") ||
    path === "/v1/observations" ||
    path.startsWith("/v1/observations/")
  )
}

export async function clockRoute(tx: Transaction, actor: Actor, request: RequestData) {
  const { method, path, body, correlationId } = request
  if (method === "GET" && (path === "/v1/clock" || path === "/v1/clock/reconciled")) {
    requireRole(actor, "staff")
    return ownClock(tx, actor, path === "/v1/clock/reconciled")
  }
  if (method === "GET" && path === "/v1/clock/reconciliation") {
    requireRole(actor, "supervisor")
    return reconciliationWorklist(tx, actor)
  }
  if (method === "GET" && path === "/v1/clock/review") {
    requireRole(actor, "supervisor")
    return pendingReview(tx, actor)
  }
  if (method !== "POST") throw missing()
  const operationId = parse(id, request.operationId)
  const match = /^\/v1\/observations\/([^/]+)\/(decision|reconcile)$/.exec(path)
  if (match) {
    requireRole(actor, "supervisor")
    const observationId = parse(id, match[1])
    const current = await getObservation(tx, actor, observationId)
    if (!current) throw missing()
    if (current.employeeId === actor.memberId) throw forbidden()
    if (match[2] === "decision") {
      const input = parse(decisionInput, body)
      return runCommand(tx, actor, { operationId, correlationId, route: path, input }, async () => {
        throw conflict("OBSERVATION_DECISION_UPGRADE", "Update TeamFlow to accept or exclude time explicitly.")
      })
    }
    const decision = parse(resolutionInput, body)
    return runCommand(tx, actor, { operationId, correlationId, route: path, input: decision }, () =>
      reconcileObservation(tx, actor, { observationId, employeeId: current.employeeId, decision, correlationId }),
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
