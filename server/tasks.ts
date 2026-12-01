import { randomUUID } from "node:crypto"
import type { z } from "zod"
import type { completeTask, newTask, Task, TaskReceipt, TaskTransition } from "../src/domain/tasks.ts"
import { audit, runCommand } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { scopedLocation } from "./directory.ts"
import { conflict, HttpFailure, missing } from "./failure.ts"
import { type Actor, requireRole } from "./identity.ts"
import { appendTask, findTask, requireTask, taskConflictFor, taskScope } from "./task-store.ts"

async function activeAssignee(tx: Transaction, actor: Actor, input: { assigneeId: string; locationId: string }) {
  const allowed = await tx.query(
    `SELECT 1 FROM memberships m JOIN location_grants g ON (g.business_id,g.member_id)=(m.business_id,m.id)
      WHERE m.business_id=$1 AND m.id=$2 AND g.location_id=$3 AND m.role='staff' AND m.revoked_at IS NULL
      FOR SHARE OF m`,
    [actor.businessId, input.assigneeId, input.locationId],
  )
  return Boolean(allowed.rowCount)
}

export async function createTask(
  tx: Transaction,
  actor: Actor,
  input: z.infer<typeof newTask>,
  correlationId: string,
) {
  if (!(await activeAssignee(tx, actor, input))) {
    throw new HttpFailure(404, "NOT_FOUND", "This resource is unavailable.", ["assigneeId"])
  }
  const id = randomUUID()
  await tx.query(
    `INSERT INTO tasks (business_id,id,location_id,assignee_id,title,details,priority,due_at,state,version)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'assigned',1)`,
    [
      actor.businessId,
      id,
      input.locationId,
      input.assigneeId,
      input.title,
      input.details ?? null,
      input.priority,
      input.dueAt,
    ],
  )
  const created = await requireTask(tx, actor, id)
  await appendTask(tx, actor, created)
  await audit(tx, actor, { action: "task.assigned", target: id, revision: 1, correlationId })
  return created
}

export type Transition = { taskId: string; operationId: string; correlationId: string; input: TaskTransition }

async function reconcile(
  tx: Transaction,
  actor: Actor,
  options: { command: Transition; location: string; input: z.infer<typeof completeTask> },
): Promise<TaskReceipt> {
  const { command, location, input } = options
  const id = randomUUID()
  await tx.query(
    `INSERT INTO task_conflicts (business_id,id,task_id,version,location_id,employee_id,operation_id,captured_at,note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      actor.businessId,
      id,
      command.taskId,
      input.expectedRevision,
      location,
      actor.memberId,
      command.operationId,
      input.capturedAt,
      input.note ?? null,
    ],
  )
  await audit(tx, actor, { action: "task.completion_reconcile", target: id, correlationId: command.correlationId })
  return { outcome: "review", conflict: await taskConflictFor(tx, actor, id) }
}

function nextTask(task: Task, change: TaskTransition) {
  const open = task.state === "assigned" || task.state === "in_progress"
  if (change.action === "start" && task.state === "assigned") {
    return { ...task, state: "in_progress" } as const
  }
  if (change.action === "complete" && task.state === "in_progress") {
    return { ...task, state: "completed", completionNote: change.note ?? null } as const
  }
  if (change.action === "cancel" && open) return { ...task, state: "cancelled" } as const
  if (change.action === "reopen" && !open) return { ...task, state: "assigned", completionNote: null } as const
  if (change.action === "edit" && open) {
    return {
      ...task,
      title: change.title,
      details: change.details ?? null,
      priority: change.priority,
      dueAt: change.dueAt,
    }
  }
  if (change.action === "reassign" && open && change.assigneeId !== task.assignee.id) {
    return {
      ...task,
      assignee: { ...task.assignee, id: change.assigneeId },
      state: "assigned",
      completionNote: null,
    } as const
  }
  throw conflict("TASK_TRANSITION", "This task cannot make that transition.")
}

async function applyTransition(
  tx: Transaction,
  actor: Actor,
  current: Task,
  command: Transition,
): Promise<TaskReceipt> {
  const { input, taskId, correlationId } = command
  const updated = nextTask(current, input)
  if (
    input.action === "reassign" &&
    !(await activeAssignee(tx, actor, { assigneeId: input.assigneeId, locationId: current.location.id }))
  ) {
    throw missing()
  }
  const changed = await tx.query(
    `UPDATE tasks SET version=version+1,assignee_id=$4,title=$5,details=$6,priority=$7,due_at=$8,state=$9,completion_note=$10
      WHERE business_id=$1 AND id=$2 AND version=$3`,
    [
      actor.businessId,
      taskId,
      current.version,
      updated.assignee.id,
      updated.title,
      updated.details,
      updated.priority,
      updated.dueAt,
      updated.state,
      updated.completionNote,
    ],
  )
  if (!changed.rowCount) throw conflict("TASK_STALE", "Refresh the assignment to see its latest state.")
  const record = await requireTask(tx, actor, taskId)
  await appendTask(tx, actor, record, "reason" in input ? input.reason : undefined)
  await audit(tx, actor, {
    action: `task.${input.action}`,
    target: taskId,
    revision: record.version,
    correlationId,
  })
  return { outcome: "updated", task: record }
}

export async function transitionTask(tx: Transaction, actor: Actor, command: Transition) {
  const { taskId, input, operationId, correlationId } = command
  const staffAction = input.action === "start" || input.action === "complete"
  requireRole(actor, staffAction ? "staff" : "supervisor")
  const historic = await taskScope(tx, actor, { taskId, revision: input.expectedRevision })
  await scopedLocation(tx, actor, historic.locationId)
  return runCommand(tx, actor, { operationId, route: `task:${taskId}`, input, correlationId }, async () => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 3))", [`${actor.businessId}:${taskId}`])
    const current = await findTask(tx, actor, taskId)
    if (!current || current.version !== input.expectedRevision) {
      if (
        input.action === "complete" &&
        historic.assigneeId === actor.memberId &&
        historic.state === "in_progress"
      ) {
        return reconcile(tx, actor, { command, location: historic.locationId, input })
      }
      throw conflict("TASK_STALE", "Refresh the assignment to see its latest state.")
    }
    return applyTransition(tx, actor, current, command)
  })
}

export async function acknowledgeTaskConflict(
  tx: Transaction,
  actor: Actor,
  input: { id: string; reason: string; correlationId: string },
) {
  const inserted = await tx.query(
    `INSERT INTO task_conflict_reviews (business_id,conflict_id,reviewer_id,reason)
       VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [actor.businessId, input.id, actor.memberId, input.reason],
  )
  if (!inserted.rowCount) throw conflict("OBSERVATION_REVIEWED", "A supervisor already reviewed this report.")
  await audit(tx, actor, {
    action: "task.completion_reviewed",
    target: input.id,
    correlationId: input.correlationId,
  })
  return taskConflictFor(tx, actor, input.id)
}
