import { z } from "zod"
import { id, type User } from "../domain/contracts"
import { newTask, task } from "../domain/tasks"
import { api, ApiError } from "./api"
import { beginDeviceIntent, clockScope, queuedDeviceItems, replaceDeviceItem, settlePunch } from "./clock-outbox"

const savedCreate = z.strictObject({ version: z.literal(1), input: newTask, taskId: id.optional() })
type Input = z.infer<typeof newTask>
type Intent = Awaited<ReturnType<typeof readTaskCreate>>

export async function taskCreateScope(user: User) {
  return `task-create-${await clockScope(user)}`
}

export async function readTaskCreate(scope: string) {
  return (await queuedDeviceItems(scope, savedCreate))[0] ?? null
}

export function beginTaskCreate(scope: string, input: Input) {
  return beginDeviceIntent(scope, { version: 1, input: newTask.parse(input) }, savedCreate)
}

export async function sendTaskCreate(scope: string, intent: NonNullable<Intent>, token: string) {
  if (intent.rejected) throw new ApiError(intent.rejected, 409)
  let result: z.infer<typeof task>
  try {
    result = await api("/v1/tasks", task, { token, body: intent.value.input, operationId: intent.operationId })
  } catch (error) {
    if (error instanceof ApiError) {
      const reason =
        error.fields?.includes("assigneeId") && error.status === 404
          ? "TASK_ASSIGNEE_UNAVAILABLE"
          : [400, 409].includes(error.status)
            ? error.code
            : undefined
      if (reason) await settlePunch(scope, intent.operationId, reason)
    }
    throw error
  }
  await replaceDeviceItem(scope, intent.operationId, { ...intent.value, taskId: result.id })
}
