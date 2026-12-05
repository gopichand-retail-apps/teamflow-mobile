import { useQuery } from "@tanstack/react-query"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Alert } from "react-native"
import type { z } from "zod"
import { ApiError } from "../../data/api"
import { settlePunch } from "../../data/clock-outbox"
import { useAccess } from "../../data/session"
import { beginTaskCreate, readTaskCreate, sendTaskCreate, taskCreateScope } from "../../data/task-create"
import type { newTask } from "../../domain/tasks"
import { errorText, text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Panel } from "../../shared/ui"
import { taskTime } from "./list"

export function useTaskCreate(enabled: boolean, open: (id: string) => void) {
  const { user, token, refresh } = useAccess()
  const busy = useRef(false)
  const mounted = useRef(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<Error>()
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const scope = useQuery({
    queryKey: ["task-create-scope", user.business.id, user.member.id],
    queryFn: () => taskCreateScope(user),
    enabled,
  })
  const id = scope.data
  const saved = useQuery({
    queryKey: ["task-create", id],
    queryFn: () => (id ? readTaskCreate(id) : null),
    enabled: Boolean(id),
  })
  const pending = saved.data

  async function run(action: () => Promise<void>) {
    if (busy.current) return
    busy.current = true
    setWorking(true)
    setError(undefined)
    try {
      await action()
    } catch (failure) {
      if (mounted.current) {
        setError(failure instanceof ApiError ? failure : new ApiError("CLOCK_STORAGE", 0))
        if (failure instanceof ApiError && failure.status === 401) await refresh().catch(() => undefined)
      }
    } finally {
      if (mounted.current) {
        await saved.refetch()
        setWorking(false)
      }
      busy.current = false
    }
  }

  const reload = () => void (scope.isError ? scope.refetch() : saved.refetch())
  const storageError = scope.error ?? saved.error
  const location = user.locations.find((item) => item.id === pending?.value.input.locationId)
  let recovery: ReactNode
  if (enabled && (storageError || !saved.isSuccess)) {
    recovery = (
      <Panel>
        {storageError ? <Feedback error={new ApiError("CLOCK_STORAGE", 0)} retry={reload} /> : <Busy />}
      </Panel>
    )
  } else if (id && pending) {
    const {
      value: { input: value, taskId },
      rejected,
      operationId,
    } = pending
    const denied = !location || (error instanceof ApiError && [403, 404].includes(error.status))
    const possiblyCreated = denied || rejected === "REPLAY_EXPIRED" || rejected === "IDEMPOTENCY_CONFLICT"
    const clear = () =>
      Alert.alert(
        text("task.clearCreate"),
        text(possiblyCreated ? "task.clearCreateUncertain" : "task.clearCreateBody"),
        [
          { text: text("common.dismiss"), style: "cancel" },
          {
            text: text("task.clearCreate"),
            style: "destructive",
            onPress: () =>
              void run(async () => {
                await settlePunch(id, operationId)
                setError(undefined)
              }),
          },
        ],
      )
    recovery = (
      <Panel>
        <Copy kind="section">{text(taskId && location ? "task.createConfirmed" : "task.recoverCreate")}</Copy>
        {location ? (
          <>
            <Copy>{value.title}</Copy>
            {value.details && <Copy>{value.details}</Copy>}
            <Copy>
              {text("task.dueDisplay", { date: taskTime(value.dueAt, location.zone), location: location.name })}
            </Copy>
          </>
        ) : (
          <Copy>{text("task.recoverDenied")}</Copy>
        )}
        {!taskId && <Copy>{text(rejected ? "task.recoverConflict" : "task.recoverBody")}</Copy>}
        {rejected ? <Copy kind="error">{errorText(rejected)}</Copy> : <Feedback error={error} />}
        <Action
          label={text(
            working
              ? "common.working"
              : rejected
                ? "task.clearCreate"
                : taskId
                  ? "task.viewCreated"
                  : "task.retryCreate",
          )}
          disabled={working || (!location && !rejected)}
          onPress={() => {
            if (rejected) clear()
            else if (taskId)
              void run(async () => {
                await settlePunch(id, operationId)
                if (mounted.current) open(taskId)
              })
            else void run(() => sendTaskCreate(id, pending, token))
          }}
        />
        {denied && !rejected && (
          <Action kind="secondary" label={text("task.clearCreate")} disabled={working} onPress={clear} />
        )}
      </Panel>
    )
  }

  function save(input: z.infer<typeof newTask>) {
    if (!id || !saved.isSuccess || pending) return
    void run(async () => {
      const intent = await beginTaskCreate(id, input)
      // A second editor may have reserved a different request while this form was open.
      if (intent.value.taskId || JSON.stringify(input) !== JSON.stringify(intent.value.input)) return
      return sendTaskCreate(id, intent, token)
    })
  }

  return { recovery, save, working, error }
}
