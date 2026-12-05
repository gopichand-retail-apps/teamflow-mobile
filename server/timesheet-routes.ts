import { decideCorrection, proposeCorrection, reviewPeriod, submitPeriod } from "../src/domain/timesheets.ts"
import { id, revisionInput } from "../src/domain/contracts.ts"
import { audit, runCommand } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { forbidden, missing } from "./failure.ts"
import { type Actor, requireRole } from "./identity.ts"
import type { RequestData } from "./routes.ts"
import { decide, propose } from "./timesheet-corrections.ts"
import { periodCsv } from "./timesheet-export.ts"
import { listPeriods, readPeriod, requirePeriod } from "./timesheet-store.ts"
import { correctionPage, periodPage } from "./timesheet-pages.ts"
import { review, submit } from "./timesheets.ts"
import { parse } from "./validation.ts"

export function timesheetPath(path: string) {
  return path === "/v1/timesheets" || path.startsWith("/v1/timesheets/")
}

export async function timesheetRoute(tx: Transaction, actor: Actor, request: RequestData) {
  const { method, path, body, correlationId } = request
  if (method === "GET") {
    if (path === "/v1/timesheets") return listPeriods(tx, actor)
    if (path === "/v1/timesheets/page") return periodPage(tx, actor, request.query)
    const history = /^\/v1\/timesheets\/([^/]+)\/corrections$/.exec(path)
    if (history) {
      if (actor.role === "admin") throw forbidden()
      const periodId = parse(id, history[1])
      await requirePeriod(tx, actor, periodId)
      return correctionPage(tx, actor, periodId, request.query)
    }
    const detail = /^\/v1\/timesheets\/([^/]+)(?:\/revisions\/(\d{1,9}))?$/.exec(path)
    if (!detail) throw missing()
    return readPeriod(tx, actor, parse(id, detail[1]), detail[2] ? Number(detail[2]) : undefined)
  }
  if (method !== "POST") throw missing()
  const operationId = parse(id, request.operationId)
  const command = <T>(input: unknown, work: () => Promise<T>) =>
    runCommand(tx, actor, { operationId, route: path, input, correlationId }, work)

  if (path === "/v1/timesheets") {
    requireRole(actor, "staff")
    const input = parse(submitPeriod, body)
    return command(input, () => submit(tx, actor, input, correlationId))
  }
  const match = /^\/v1\/timesheets\/([^/]+)\/(review|export|corrections)(?:\/([^/]+)\/review)?$/.exec(path)
  if (!match) throw missing()
  const periodId = parse(id, match[1])
  if (match[2] === "export" && !match[3]) {
    requireRole(actor, "admin")
    const input = parse(revisionInput, body)
    const period = await readPeriod(tx, actor, periodId, input.expectedRevision)
    return command(input, async () => {
      await audit(tx, actor, {
        action: "timesheet.exported",
        target: periodId,
        revision: period.revision,
        correlationId,
      })
      return periodCsv(period)
    })
  }

  if (actor.role === "admin") throw forbidden()
  await readPeriod(tx, actor, periodId)
  if (match[2] === "review" && !match[3]) {
    requireRole(actor, "supervisor")
    const input = parse(reviewPeriod, body)
    return command(input, () => review(tx, actor, { ...input, id: periodId, correlationId }))
  }
  if (match[2] === "corrections" && !match[3]) {
    const input = parse(proposeCorrection, body)
    return command(input, () => propose(tx, actor, { ...input, periodId, correlationId }))
  }
  if (match[2] === "corrections" && match[3]) {
    requireRole(actor, "supervisor")
    const input = parse(decideCorrection, body)
    const correctionId = parse(id, match[3])
    return command(input, () => decide(tx, actor, { ...input, periodId, correctionId, correlationId }))
  }
  throw missing()
}
