import { clockPath, clockRoute } from "./clock-routes.ts"
import {
  bootstrapInput,
  draftInput,
  emptyInput,
  enrollInput,
  grantInput,
  id,
  inviteInput,
  locationInput,
  revisionInput,
  scheduleQuery,
  shiftInput,
  signInInput,
} from "../src/domain/contracts.ts"
import { audit, runCommand } from "./commands.ts"
import { digest } from "./credentials.ts"
import type { Transaction } from "./db.ts"
import { grantLocation, invite, me, revoke, roster, scopedLocation } from "./directory.ts"
import { HttpFailure, missing } from "./failure.ts"
import { parse } from "./validation.ts"
import { isTaskPath, taskRoute } from "./task-routes.ts"
import { timesheetPath, timesheetRoute } from "./timesheet-routes.ts"
import { addLocation, bootstrap, enroll, identify, requireRole, signIn } from "./identity.ts"
import { authorizeDraft, changeShift, createDraft, listShifts, nextShift, readShift } from "./schedule.ts"

export type RequestData = {
  method: string
  path: string
  query: URLSearchParams
  token: string
  operationId: string | undefined
  correlationId: string
  body: unknown
}

export const authPaths = new Set(["/v1/auth/sign-in", "/v1/auth/enroll", "/v1/auth/bootstrap"])

export async function route(tx: Transaction, request: RequestData): Promise<unknown> {
  const { method, path, query, body, correlationId } = request
  if (method === "POST" && authPaths.has(path)) {
    if (path === "/v1/auth/sign-in") return signIn(tx, parse(signInInput, body), correlationId)
    if (path === "/v1/auth/enroll") return enroll(tx, parse(enrollInput, body), correlationId)
    return bootstrap(tx, parse(bootstrapInput, body), correlationId)
  }

  const actor = await identify(tx, request.token)
  if (clockPath(path)) return clockRoute(tx, actor, request)
  if (timesheetPath(path)) return timesheetRoute(tx, actor, request)
  if (isTaskPath(path)) return taskRoute(tx, actor, request)
  const shiftMatch = /^\/v1\/shifts\/([^/]+)(?:\/(draft|publish|cancel))?$/.exec(path)
  if (method === "GET") {
    if (path === "/v1/me") return me(tx, actor)
    if (path === "/v1/roster") return roster(tx, actor)
    if (path === "/v1/shifts") {
      const data = { from: query.get("from"), to: query.get("to"), cursor: query.get("cursor") ?? undefined }
      if ([...query.keys()].some((key) => query.getAll(key).length > 1 || !Object.hasOwn(data, key))) {
        throw new HttpFailure(400, "INVALID_INPUT", "Check the supplied fields.")
      }
      return listShifts(tx, actor, parse(scheduleQuery, data))
    }
    if (path === "/v1/shifts/next") return nextShift(tx, actor)
    if (shiftMatch && !shiftMatch[2]) return readShift(tx, actor, parse(id, shiftMatch[1]))
    throw missing()
  }

  if (method !== "POST") throw missing()
  if (path === "/v1/auth/logout") {
    parse(emptyInput, body)
    await tx.query("DELETE FROM sessions WHERE digest = $1", [digest(request.token)])
    await audit(tx, actor, { action: "session.logout", target: actor.memberId, correlationId })
    return { ok: true }
  }

  const command = <T>(input: unknown, mutate: () => Promise<T>) =>
    runCommand(
      tx,
      actor,
      { operationId: parse(id, request.operationId), route: path, input, correlationId },
      mutate,
    )
  if (path.startsWith("/v1/admin/")) {
    requireRole(actor, "admin")
    return adminRoute({ tx, actor, request, command })
  }
  if (path === "/v1/shifts") {
    const input = parse(shiftInput, body)
    await authorizeDraft(tx, actor, input)
    return command(input, () => createDraft(tx, actor, input, correlationId))
  }
  if (shiftMatch?.[2]) {
    requireRole(actor, "supervisor")
    const shiftId = parse(id, shiftMatch[1])
    await readShift(tx, actor, shiftId)
    if (shiftMatch[2] === "draft") {
      const input = parse(draftInput, body)
      return command(input, () =>
        changeShift(tx, actor, {
          shiftId,
          correlationId,
          expectedRevision: input.expectedRevision,
          status: "draft",
          span: input,
        }),
      )
    }
    const status = shiftMatch[2] === "publish" ? "published" : "cancelled"
    const input = parse(revisionInput, body)
    return command(input, () => changeShift(tx, actor, { shiftId, correlationId, status, ...input }))
  }
  throw missing()
}

function adminRoute({
  tx,
  actor,
  request,
  command,
}: {
  tx: Transaction
  actor: Awaited<ReturnType<typeof identify>>
  request: RequestData
  command: <T>(input: unknown, mutate: () => Promise<T>) => Promise<T>
}) {
  const { path, body, correlationId } = request
  if (path === "/v1/admin/locations") {
    const input = parse(locationInput, body)
    return command(input, async () => {
      const location = await addLocation(tx, actor.businessId, input)
      await audit(tx, actor, { action: "location.create", target: location.id, correlationId })
      return location
    })
  }
  if (path === "/v1/admin/enrollment-codes") {
    const input = parse(inviteInput, body)
    return command(input, async () => {
      await scopedLocation(tx, actor, input.locationId)
      return invite(tx, actor, input, correlationId)
    })
  }
  const membership = /^\/v1\/admin\/memberships\/([^/]+)\/(revoke|locations)$/.exec(path)
  if (membership) {
    const memberId = parse(id, membership[1])
    if (membership[2] === "revoke") {
      return command(parse(emptyInput, body), () => revoke(tx, actor, memberId, correlationId))
    }
    const input = parse(grantInput, body)
    return command(input, () => grantLocation(tx, actor, { memberId, ...input }, correlationId))
  }
  throw missing()
}
