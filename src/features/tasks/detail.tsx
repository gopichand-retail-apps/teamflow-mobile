import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { enqueueDeviceItem } from "../../data/clock-outbox"
import { ApiError } from "../../data/api"
import { useCommand } from "../../data/commands"
import { useAccess } from "../../data/session"
import { note } from "../../domain/clock"
import { completeTask, type Task, taskReceipt } from "../../domain/tasks"
import type { Routes } from "../../navigation"
import { text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel } from "../../shared/ui"
import { queueKey, taskPath, useTask, useTaskQueue } from "./data"
import { taskTime } from "./list"

type Props = NativeStackScreenProps<Routes, "Task">
export function TaskScreen(props: Props) {
  const query = useTask(props.route.params.id)
  const denied = query.error instanceof ApiError && [403, 404].includes(query.error.status)
  if (!query.data || denied)
    return (
      <Page>
        {query.isPending && <Busy />}
        <Feedback error={query.error} retry={() => void query.refetch()} />
      </Page>
    )
  return <Assignment {...props} item={query.data} error={query.error} refresh={() => void query.refetch()} />
}

function Assignment({
  item,
  navigation,
  error,
  refresh,
}: Props & { item: Task; error: Error | null; refresh: () => void }) {
  const supervisor = useAccess().user.member.role === "supervisor"
  return (
    <Page>
      <Copy kind="title">{item.title}</Copy>
      <Panel>
        <Copy>{text(`task.state.${item.state}`)}</Copy>
        <Copy>{text(`task.priority.${item.priority}`)}</Copy>
        <Copy>
          {text("task.dueDisplay", {
            date: taskTime(item.dueAt, item.location.zone),
            location: item.location.name,
          })}
        </Copy>
        <Copy>{text("task.assignedTo", { member: item.assignee.name })}</Copy>
        <Copy kind="muted">{text("task.version", { version: item.version })}</Copy>
        {item.details && <Copy>{item.details}</Copy>}
        {item.completionNote && <Copy>{text("task.completedWith", { note: item.completionNote })}</Copy>}
      </Panel>
      <Feedback error={error} retry={refresh} />
      {supervisor ? (
        <SupervisorActions
          item={item}
          openEditor={(mode) => navigation.navigate("TaskEditor", { id: item.id, mode })}
        />
      ) : (
        <StaffActions item={item} />
      )}
    </Page>
  )
}

function SupervisorActions({ item, openEditor }: { item: Task; openEditor: (mode: "edit" | "reassign") => void }) {
  const { token } = useAccess()
  const client = useQueryClient()
  const command = useCommand(token)
  const [reason, setReason] = useState("")
  const valid = note.safeParse(reason)
  const open = item.state === "assigned" || item.state === "in_progress"
  async function change() {
    if (!valid.success) return
    const result = await command.run(`${taskPath(item.id)}/transitions`, taskReceipt, {
      action: open ? "cancel" : "reopen",
      expectedRevision: item.version,
      reason: valid.data,
    })
    if (result?.outcome === "updated") {
      setReason("")
      client.setQueryData(["task", item.id], result.task)
      await client.invalidateQueries({ queryKey: ["tasks"] })
    }
  }
  return (
    <Panel>
      {open && (
        <>
          <Action kind="secondary" label={text("task.edit")} onPress={() => openEditor("edit")} />
          <Action kind="secondary" label={text("task.reassign")} onPress={() => openEditor("reassign")} />
        </>
      )}
      <Field label={text("task.changeReason")} value={reason} onChangeText={setReason} maxLength={240} />
      <Feedback
        error={command.error}
        retry={
          command.error?.code === "TASK_STALE"
            ? () => void client.invalidateQueries({ queryKey: ["task", item.id] })
            : undefined
        }
      />
      <Action
        kind={open ? "danger" : "secondary"}
        label={text(open ? "task.cancel" : "task.reopen")}
        disabled={!valid.success || command.working}
        onPress={() => void change()}
      />
    </Panel>
  )
}

function StaffActions({ item }: { item: Task }) {
  const { token } = useAccess()
  const client = useQueryClient()
  const command = useCommand(token)
  const { scope, entries, error } = useTaskQueue()
  const [comment, setComment] = useState("")
  const [failure, setFailure] = useState<Error>()
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const pending = entries.data?.some(({ rejected, value }) => !rejected && value.taskId === item.id)
  async function start() {
    const result = await command.run(`${taskPath(item.id)}/transitions`, taskReceipt, {
      action: "start",
      expectedRevision: item.version,
    })
    if (result?.outcome === "updated") {
      client.setQueryData(["task", item.id], result.task)
      await client.invalidateQueries({ queryKey: ["tasks"] })
    }
  }
  async function complete() {
    if (!scope || savingRef.current || pending) return
    const payload = completeTask.safeParse({
      action: "complete",
      expectedRevision: item.version,
      capturedAt: new Date().toISOString(),
      note: comment.trim() || undefined,
    })
    if (!payload.success) {
      setFailure(new ApiError("INVALID_INPUT", 400))
      return
    }
    savingRef.current = true
    setSaving(true)
    setFailure(undefined)
    try {
      await enqueueDeviceItem(scope, { taskId: item.id, completion: payload.data })
      setComment("")
      await client.invalidateQueries({ queryKey: queueKey(scope) })
    } catch (error) {
      setFailure(error instanceof ApiError ? error : new ApiError("CLOCK_STORAGE", 0))
    } finally {
      setSaving(false)
      savingRef.current = false
    }
  }
  return (
    <>
      <Feedback
        error={command.error ?? failure ?? error}
        retry={
          command.error?.code === "TASK_STALE"
            ? () => void client.invalidateQueries({ queryKey: ["task", item.id] })
            : undefined
        }
      />
      {item.state === "assigned" && (
        <Action label={text("task.start")} disabled={command.working} onPress={() => void start()} />
      )}
      {item.state === "in_progress" && (
        <Panel>
          {pending ? (
            <Copy kind="warning">{text("task.pending")}</Copy>
          ) : (
            <>
              <Field
                label={text("task.completionNote")}
                value={comment}
                onChangeText={setComment}
                maxLength={240}
                multiline
              />
              <Action
                label={text("task.complete")}
                disabled={!scope || !entries.isSuccess || saving}
                onPress={() => void complete()}
              />
            </>
          )}
        </Panel>
      )}
    </>
  )
}
