import { id } from "../src/domain/contracts.ts"
import { newTask, taskDecision, taskTransition } from "../src/domain/tasks.ts"
import { runCommand } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { scopedLocation } from "./directory.ts"
import { forbidden, missing } from "./failure.ts"
import { type Actor, requireRole } from "./identity.ts"
import type { RequestData } from "./routes.ts"
import { listTaskConflicts, requireTask, taskConflictFor, tasksFor } from "./task-store.ts"
import { acknowledgeTaskConflict, createTask, transitionTask } from "./tasks.ts"
import { parse } from "./validation.ts"

export function isTaskPath(path: string) {
  return (
    path === "/v1/tasks" ||
    path.startsWith("/v1/tasks/") ||
    path === "/v1/task-conflicts" ||
    path.startsWith("/v1/task-conflicts/")
  )
}

export async function taskRoute(tx: Transaction, actor: Actor, request: RequestData) {
  const { method, path, body, correlationId } = request
  if (actor.role === "admin") throw forbidden()
  if (method === "GET") {
    if (path === "/v1/tasks") return tasksFor(tx, actor)
    if (path === "/v1/task-conflicts") return listTaskConflicts(tx, actor)
    const match = /^\/v1\/tasks\/([^/]+)$/.exec(path)
    if (!match) throw missing()
    return requireTask(tx, actor, parse(id, match[1]))
  }
  if (method !== "POST") throw missing()
  const operationId = parse(id, request.operationId)
  if (path === "/v1/tasks") {
    requireRole(actor, "supervisor")
    const input = parse(newTask, body)
    await scopedLocation(tx, actor, input.locationId)
    return runCommand(tx, actor, { operationId, correlationId, route: path, input }, () =>
      createTask(tx, actor, input, correlationId),
    )
  }
  const change = /^\/v1\/tasks\/([^/]+)\/transitions$/.exec(path)
  if (change) {
    const taskId = parse(id, change[1])
    return transitionTask(tx, actor, { taskId, operationId, correlationId, input: parse(taskTransition, body) })
  }
  const decision = /^\/v1\/task-conflicts\/([^/]+)\/review$/.exec(path)
  if (decision) {
    requireRole(actor, "supervisor")
    const conflictId = parse(id, decision[1])
    await taskConflictFor(tx, actor, conflictId)
    const input = parse(taskDecision, body)
    return runCommand(tx, actor, { operationId, correlationId, route: path, input }, () =>
      acknowledgeTaskConflict(tx, actor, { id: conflictId, ...input, correlationId }),
    )
  }
  throw missing()
}
