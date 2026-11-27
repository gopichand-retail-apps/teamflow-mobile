import type { Task, TaskConflict } from "../src/domain/tasks.ts"
import type { Transaction } from "./db.ts"
import { missing } from "./failure.ts"
import type { Actor } from "./identity.ts"

const taskSelect = `SELECT t.id,t.title,t.details,t.priority,t.state,t.version,t.due_at AS "dueAt",
  t.completion_note AS "completionNote",
  jsonb_build_object('id',l.id,'name',l.name,'zone',l.zone) AS location,
  jsonb_build_object('id',m.id,'name',m.name) AS assignee
  FROM tasks t JOIN locations l ON (l.business_id,l.id)=(t.business_id,t.location_id)
  JOIN memberships m ON (m.business_id,m.id)=(t.business_id,t.assignee_id)
  WHERE t.business_id=$1`
type TaskRow = Omit<Task, "dueAt"> & { dueAt: Date }
const serialize = (row: TaskRow): Task => ({ ...row, dueAt: row.dueAt.toISOString() })

export async function tasksFor(tx: Transaction, actor: Actor) {
  const { rows } = await tx.query<TaskRow>(
    `${taskSelect} ORDER BY (t.state IN ('completed','cancelled')),t.due_at,t.id LIMIT 50`,
    [actor.businessId],
  )
  return rows.map(serialize)
}

export async function findTask(tx: Transaction, actor: Actor, taskId: string) {
  const { rows } = await tx.query<TaskRow>(`${taskSelect} AND t.id=$2`, [actor.businessId, taskId])
  return rows[0] ? serialize(rows[0]) : undefined
}

export async function requireTask(tx: Transaction, actor: Actor, taskId: string) {
  const task = await findTask(tx, actor, taskId)
  if (!task) throw missing()
  return task
}

export async function taskScope(tx: Transaction, actor: Actor, input: { taskId: string; revision: number }) {
  const { rows } = await tx.query<{ locationId: string; assigneeId: string; state: Task["state"] }>(
    `SELECT location_id AS "locationId", assignee_id AS "assigneeId", state FROM task_versions
      WHERE business_id=$1 AND task_id=$2 AND version=$3`,
    [actor.businessId, input.taskId, input.revision],
  )
  if (!rows[0]) throw missing()
  return rows[0]
}

export async function appendTask(tx: Transaction, actor: Actor, task: Task, reason?: string) {
  await tx.query(
    `INSERT INTO task_versions (business_id,task_id,version,location_id,assignee_id,state,snapshot,reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      actor.businessId,
      task.id,
      task.version,
      task.location.id,
      task.assignee.id,
      task.state,
      JSON.stringify(task),
      reason ?? null,
    ],
  )
}

type ConflictRow = Omit<TaskConflict, "capturedAt" | "receivedAt"> & { capturedAt: Date; receivedAt: Date }
const conflicts = `SELECT c.id,c.task_id AS "taskId",c.version AS "expectedRevision",
    v.snapshot->>'title' AS title,c.captured_at AS "capturedAt",c.received_at AS "receivedAt", c.note,d.reason,
    jsonb_build_object('id',l.id,'name',l.name,'zone',l.zone) AS location,
    jsonb_build_object('id',m.id,'name',m.name) AS employee
  FROM task_conflicts c
  JOIN task_versions v ON (v.business_id,v.task_id,v.version)=(c.business_id,c.task_id,c.version)
  JOIN locations l ON (l.business_id,l.id)=(c.business_id,c.location_id)
  JOIN memberships m ON (m.business_id,m.id)=(c.business_id,c.employee_id)
  LEFT JOIN task_conflict_reviews d ON (d.business_id,d.conflict_id)=(c.business_id,c.id)
  WHERE c.business_id=$1`
const serializeConflict = (row: ConflictRow): TaskConflict => ({
  ...row,
  capturedAt: row.capturedAt.toISOString(),
  receivedAt: row.receivedAt.toISOString(),
})
export async function taskConflictFor(tx: Transaction, actor: Actor, id: string) {
  const { rows } = await tx.query<ConflictRow>(`${conflicts} AND c.id=$2`, [actor.businessId, id])
  if (!rows[0]) throw missing()
  return serializeConflict(rows[0])
}
export async function listTaskConflicts(tx: Transaction, actor: Actor) {
  const { rows } = await tx.query<ConflictRow>(
    `${conflicts} ORDER BY (d.conflict_id IS NULL) DESC,c.received_at,c.id LIMIT 30`,
    [actor.businessId],
  )
  return rows.map(serializeConflict)
}
