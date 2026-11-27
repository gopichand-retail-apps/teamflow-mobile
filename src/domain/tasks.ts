import { z } from "zod"
import { note } from "./clock.ts"
import { displayName, id, instant, location, revisionInput } from "./contracts.ts"

export const priority = z.enum(["low", "normal", "high"])
export const taskState = z.enum(["assigned", "in_progress", "completed", "cancelled"])
const fields = { title: displayName, details: note.optional(), dueAt: instant, priority }
export const newTask = z.strictObject({ ...fields, locationId: id, assigneeId: id })
export const completeTask = revisionInput.extend({
  action: z.literal("complete"),
  capturedAt: instant,
  note: note.optional(),
})
export const taskTransition = z.discriminatedUnion("action", [
  completeTask,
  revisionInput.extend({ action: z.literal("start") }),
  revisionInput.extend({ action: z.literal("reassign"), assigneeId: id, reason: note }),
  revisionInput.extend({ action: z.literal("cancel"), reason: note }),
  revisionInput.extend({ action: z.literal("reopen"), reason: note }),
  revisionInput.extend({ action: z.literal("edit"), ...fields }),
])
export const task = z.strictObject({
  id,
  location,
  assignee: z.strictObject({ id, name: displayName }),
  title: displayName,
  details: note.nullable(),
  dueAt: instant,
  priority,
  state: taskState,
  version: z.number().int().positive(),
  completionNote: note.nullable(),
})
export const taskList = z.array(task).max(50)
export const taskConflict = z.strictObject({
  id,
  taskId: id,
  title: displayName,
  expectedRevision: z.number().int().positive(),
  location,
  employee: z.strictObject({ id, name: displayName }),
  capturedAt: instant,
  receivedAt: instant,
  note: note.nullable(),
  reason: note.nullable(),
})
export const taskConflictList = z.array(taskConflict).max(30)
export const taskReceipt = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("updated"), task }),
  z.strictObject({ outcome: z.literal("review"), conflict: taskConflict }),
])
export const taskDecision = z.strictObject({ reason: note })
export const pendingCompletion = z.strictObject({ taskId: id, completion: completeTask })
export type Task = z.infer<typeof task>
export type TaskTransition = z.infer<typeof taskTransition>
export type TaskConflict = z.infer<typeof taskConflict>
export type TaskReceipt = z.infer<typeof taskReceipt>
export type PendingCompletion = z.infer<typeof pendingCompletion>
