import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { Alert } from "react-native"
import { useCommand } from "../../data/commands"
import { settlePunch } from "../../data/clock-outbox"
import { useAccess } from "../../data/session"
import { note } from "../../domain/clock"
import { type Task, taskConflict, type TaskConflict } from "../../domain/tasks"
import type { Routes } from "../../navigation"
import { errorText, text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel } from "../../shared/ui"
import { queueKey, refreshTaskDelivery, useTaskConflicts, useTaskQueue, useTasks } from "./data"
import { flushTaskQueue } from "../../data/task-sync"

export function taskTime(value: string, zone: string) {
  return new Intl.DateTimeFormat("en", {
    timeZone: zone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value))
}

function byDueDate(tasks: Task[]) {
  const groups = new Map<string, Task[]>()
  for (const task of tasks) {
    const day = new Intl.DateTimeFormat("en", { timeZone: task.location.zone, dateStyle: "full" }).format(
      new Date(task.dueAt),
    )
    const group = groups.get(day)
    if (group) group.push(task)
    else groups.set(day, [task])
  }
  return [...groups]
}

export function TasksScreen({ navigation }: NativeStackScreenProps<Routes, "Tasks">) {
  const supervisor = useAccess().user.member.role === "supervisor"
  const tasks = useTasks()
  const conflicts = useTaskConflicts()
  return (
    <Page>
      <Copy kind="title">{text("task.title")}</Copy>
      {supervisor && (
        <Action label={text("task.new")} onPress={() => navigation.navigate("TaskEditor", { mode: "create" })} />
      )}
      <Action
        kind="secondary"
        label={text("common.refresh")}
        onPress={() => {
          void tasks.refetch()
          void conflicts.refetch()
        }}
      />
      {!supervisor && <Pending />}
      <Feedback error={tasks.error} />
      {tasks.isPending && <Busy />}
      {tasks.isSuccess && !tasks.data.length && <Copy>{text("task.empty")}</Copy>}
      {byDueDate(tasks.data ?? []).map(([day, items]) => (
        <TaskGroup key={day} day={day} items={items} open={(id) => navigation.navigate("Task", { id })} />
      ))}
      <Copy kind="section">{text("task.reports")}</Copy>
      <Feedback error={conflicts.error} />
      {conflicts.isPending && <Busy />}
      {conflicts.isSuccess && !conflicts.data.length && <Copy>{text("task.noReports")}</Copy>}
      {conflicts.data?.map((item) => (
        <Report key={item.id} item={item} supervisor={supervisor} />
      ))}
    </Page>
  )
}

function TaskGroup({ day, items, open }: { day: string; items: Task[]; open: (id: string) => void }) {
  return (
    <>
      <Copy kind="section">{day}</Copy>
      {items.map((item) => (
        <Panel key={item.id}>
          <Copy kind="section">{item.title}</Copy>
          <Copy>
            {text("task.summary", {
              state: text(`task.state.${item.state}`),
              priority: text(`task.priority.${item.priority}`),
            })}
          </Copy>
          <Copy kind="muted">
            {text("task.dueDisplay", {
              date: taskTime(item.dueAt, item.location.zone),
              location: item.location.name,
            })}
          </Copy>
          <Copy>{item.assignee.name}</Copy>
          <Action
            kind="secondary"
            label={text("task.open", { title: item.title })}
            onPress={() => open(item.id)}
          />
        </Panel>
      ))}
    </>
  )
}

function Pending() {
  const client = useQueryClient()
  const { token, user } = useAccess()
  const { scope, entries, error } = useTaskQueue()
  const [failure, setFailure] = useState<Error>()
  const [syncing, setSyncing] = useState(false)
  const syncingRequest = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => syncingRequest.current?.abort(), [])

  async function sync(scope: string) {
    if (syncingRequest.current) return
    const request = new AbortController()
    syncingRequest.current = request
    setSyncing(true)
    setFailure(undefined)
    try {
      await flushTaskQueue(scope, token, request.signal)
    } catch (error) {
      if (!request.signal.aborted) setFailure(error instanceof Error ? error : new Error())
    } finally {
      if (!request.signal.aborted) {
        await refreshTaskDelivery(client, scope)
        setSyncing(false)
      }
      syncingRequest.current = undefined
    }
  }
  async function discard(scope: string, operationId: string) {
    setFailure(undefined)
    try {
      await settlePunch(scope, operationId)
      await client.invalidateQueries({ queryKey: queueKey(scope) })
    } catch (error) {
      setFailure(error instanceof Error ? error : new Error())
    }
  }
  return (
    <>
      <Feedback error={error ?? failure} />
      {scope && entries.data?.some((entry) => !entry.rejected) && (
        <Action kind="secondary" label={text("task.sync")} disabled={syncing} onPress={() => void sync(scope)} />
      )}
      {entries.data?.map((entry) => (
        <Panel key={entry.operationId}>
          <Copy kind={entry.rejected ? "error" : "warning"}>
            {entry.rejected ? errorText(entry.rejected) : text("task.pending")}
          </Copy>
          <Copy kind="muted">{taskTime(entry.value.completion.capturedAt, user.locations[0]?.zone ?? "UTC")}</Copy>
          {entry.value.completion.note && <Copy>{entry.value.completion.note}</Copy>}
          {entry.rejected && scope && (
            <Action
              kind="secondary"
              label={text("task.clearRejected")}
              onPress={() =>
                Alert.alert(text("task.clearRejected"), text("task.rejectedDiscard"), [
                  { text: text("common.dismiss"), style: "cancel" },
                  {
                    text: text("task.clearRejected"),
                    style: "destructive",
                    onPress: () => void discard(scope, entry.operationId),
                  },
                ])
              }
            />
          )}
        </Panel>
      ))}
    </>
  )
}

function Report({ item, supervisor }: { item: TaskConflict; supervisor: boolean }) {
  const { token } = useAccess()
  const client = useQueryClient()
  const command = useCommand(token)
  const [reason, setReason] = useState("")
  const valid = note.safeParse(reason)
  async function review() {
    if (!valid.success) return
    const result = await command.run(`/v1/task-conflicts/${item.id}/review`, taskConflict, { reason: valid.data })
    if (result) await client.invalidateQueries({ queryKey: ["task-conflicts"] })
  }
  return (
    <Panel>
      <Copy kind={item.reason ? "success" : "warning"}>
        {text(item.reason ? "task.reviewed" : "task.awaiting")}
      </Copy>
      <Copy>{text("task.reportSummary", { title: item.title, member: item.employee.name })}</Copy>
      <Copy kind="muted">
        {text("task.captured", {
          date: taskTime(item.capturedAt, item.location.zone),
          location: item.location.name,
        })}
      </Copy>
      {item.note && <Copy>{item.note}</Copy>}
      {item.reason && <Copy>{item.reason}</Copy>}
      {supervisor && !item.reason && (
        <>
          <Copy>{text("task.reviewHelp")}</Copy>
          <Field label={text("task.reviewReason")} value={reason} onChangeText={setReason} maxLength={240} />
          <Feedback error={command.error} />
          <Action
            label={text("task.review")}
            disabled={!valid.success || command.working}
            onPress={() => void review()}
          />
        </>
      )}
    </Panel>
  )
}
