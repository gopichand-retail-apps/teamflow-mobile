import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { View } from "react-native"
import { api } from "../../data/api"
import { useCommand } from "../../data/commands"
import { useAccess } from "../../data/session"
import { rosterResult } from "../../domain/contracts"
import { newTask, priority, type Task, taskReceipt, taskTransition } from "../../domain/tasks"
import { resolveLocationInstant, ShiftTimeError, zonedEditValue } from "../../domain/time"
import type { Routes } from "../../navigation"
import { errorText, text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel, styles } from "../../shared/ui"
import { taskPath, useTask } from "./data"
import { useTaskCreate } from "./create-recovery"

type Props = NativeStackScreenProps<Routes, "TaskEditor">

export function TaskEditor(props: Props) {
  const { user } = useAccess()
  const id = "id" in props.route.params ? props.route.params.id : undefined
  const query = useTask(id)
  if (user.member.role !== "supervisor")
    return (
      <Page>
        <Copy>{errorText("FORBIDDEN")}</Copy>
      </Page>
    )
  if (id && (!query.data || query.error))
    return (
      <Page>
        {query.isPending && <Busy />}
        <Feedback error={query.error} retry={() => void query.refetch()} />
      </Page>
    )
  return <TaskForm {...props} existing={query.data} />
}

function TaskForm({ existing, navigation, route }: Props & { existing?: Task }) {
  const { token, user } = useAccess()
  const client = useQueryClient()
  const command = useCommand(token)
  const mode = route.params.mode
  const create = useTaskCreate(mode === "create", (id) => {
    void client.invalidateQueries({ queryKey: ["tasks"] })
    navigation.replace("Task", { id })
  })
  const working = command.working || create.working
  const reassign = mode === "reassign"
  const assign = mode !== "edit"
  const roster = useQuery({
    queryKey: ["roster"],
    enabled: assign,
    queryFn: ({ signal }) => api("/v1/roster", rosterResult, { token, signal }),
  })
  const [revision] = useState(existing?.version)
  const [locationId, setLocationId] = useState(existing?.location.id ?? user.locations[0]?.id ?? "")
  const [assigneeId, setAssigneeId] = useState("")
  const [title, setTitle] = useState(existing?.title ?? "")
  const [details, setDetails] = useState(existing?.details ?? "")
  const [level, setLevel] = useState<Task["priority"]>(existing?.priority ?? "normal")
  const [due, setDue] = useState(() =>
    existing ? zonedEditValue(existing.dueAt, existing.location.zone) : { local: "", offset: undefined },
  )
  const [reason, setReason] = useState("")
  const [invalid, setInvalid] = useState(false)
  const [dueError, setDueError] = useState<ShiftTimeError>()
  const location = user.locations.find((item) => item.id === locationId)
  const members =
    roster.data?.filter(
      (member) => member.locationId === locationId && !member.revoked && member.id !== existing?.assignee.id,
    ) ?? []

  async function save(offset = due.offset) {
    setInvalid(false)
    setDueError(undefined)
    let dueAt: string | undefined
    if (!reassign) {
      if (!location || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(due.local)) {
        setInvalid(true)
        return
      }
      try {
        dueAt = resolveLocationInstant(due.local, offset, location.zone)
      } catch (error) {
        if (!(error instanceof ShiftTimeError)) throw error
        setDueError(error)
        return
      }
    }
    const fields = { title, details: details.trim() || undefined, dueAt, priority: level }
    if (existing) {
      const payload = taskTransition.safeParse(
        reassign
          ? { action: "reassign", assigneeId, reason, expectedRevision: revision }
          : { action: "edit", ...fields, expectedRevision: revision },
      )
      if (!payload.success) {
        setInvalid(true)
        return
      }
      const result = await command.run(`${taskPath(existing.id)}/transitions`, taskReceipt, payload.data)
      if (result?.outcome !== "updated") return
      client.setQueryData(["task", existing.id], result.task)
      await client.invalidateQueries({ queryKey: ["tasks"] })
      navigation.goBack()
    } else {
      const payload = newTask.safeParse({ ...fields, locationId, assigneeId })
      if (!payload.success) {
        setInvalid(true)
        return
      }
      create.save(payload.data)
    }
  }
  if (create.recovery) return <Page>{create.recovery}</Page>

  return (
    <Page>
      <Copy kind="title">{text(mode === "create" ? "task.new" : reassign ? "task.reassign" : "task.edit")}</Copy>
      {mode === "create" && (
        <Panel>
          <Copy kind="section">{text("shift.place")}</Copy>
          {user.locations.map((item) => (
            <Action
              key={item.id}
              kind="secondary"
              label={item.name}
              selected={locationId === item.id}
              onPress={() => {
                setLocationId(item.id)
                setAssigneeId("")
                setDue({ local: due.local, offset: undefined })
                setDueError(undefined)
              }}
            />
          ))}
        </Panel>
      )}
      {assign && (
        <Panel>
          <Copy kind="section">{text("task.assignTo")}</Copy>
          {roster.isPending && <Busy />}
          {roster.isSuccess && !members.length && <Copy>{text("task.noAssignee")}</Copy>}
          <Feedback error={roster.error} retry={() => void roster.refetch()} />
          {members.map((member) => (
            <Action
              key={member.id}
              kind="secondary"
              label={member.name}
              selected={assigneeId === member.id}
              onPress={() => setAssigneeId(member.id)}
            />
          ))}
        </Panel>
      )}
      <Panel>
        {reassign ? (
          <Field label={text("task.changeReason")} value={reason} onChangeText={setReason} maxLength={240} />
        ) : (
          <>
            <Field label={text("task.name")} value={title} onChangeText={setTitle} maxLength={80} />
            <Field
              label={text("task.details")}
              value={details}
              onChangeText={setDetails}
              maxLength={240}
              multiline
            />
            {location && <Copy kind="muted">{location.zone}</Copy>}
            <Field
              label={text("task.dueInput")}
              value={due.local}
              onChangeText={(local) => {
                setDue({ local, offset: undefined })
                setDueError(undefined)
              }}
              maxLength={16}
            />
            <Copy kind="section">{text("task.priority")}</Copy>
            <View style={styles.wrap}>
              {priority.options.map((item) => (
                <Action
                  key={item}
                  kind="secondary"
                  label={text(`task.priority.${item}`)}
                  selected={level === item}
                  onPress={() => setLevel(item)}
                />
              ))}
            </View>
            {dueError && <Copy kind="error">{errorText(dueError.code)}</Copy>}
            {dueError?.choices?.map((offset) => (
              <Action
                key={offset}
                kind="secondary"
                label={text("shift.offsetValue", { offset })}
                disabled={working}
                onPress={() => {
                  setDue({ ...due, offset })
                  void save(offset)
                }}
              />
            ))}
          </>
        )}
        {invalid && <Copy kind="error">{text("task.invalid")}</Copy>}
        <Feedback error={command.error ?? create.error} />
        <Action
          label={text(working ? "common.working" : "task.save")}
          disabled={working || !location || (assign && !assigneeId)}
          onPress={() => void save()}
        />
      </Panel>
    </Page>
  )
}
