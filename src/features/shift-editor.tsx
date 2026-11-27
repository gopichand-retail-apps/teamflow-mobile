import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { View } from "react-native"
import { api } from "../data/api"
import { useCommand } from "../data/commands"
import { useAccess } from "../data/session"
import {
  type Location,
  rosterResult,
  type Shift,
  shift as shiftSchema,
  type Span,
  spanInput,
} from "../domain/contracts"
import { resolveShiftTime, ShiftTimeError, zonedEditValue } from "../domain/time"
import type { Routes } from "../navigation"
import { errorText, text } from "../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel, styles } from "../shared/ui"
import { duration, useShift } from "./shift"

type EditorProps = NativeStackScreenProps<Routes, "EditShift">

export function ShiftEditor(props: EditorProps) {
  const { user } = useAccess()
  const id = props.route.params?.id
  const result = useShift(id)
  if (id && result.isPending)
    return (
      <Page>
        <Busy />
      </Page>
    )
  if (id && !result.data)
    return (
      <Page>
        <Feedback error={result.error} retry={() => void result.refetch()} />
      </Page>
    )
  if (user.member.role !== "supervisor")
    return (
      <Page>
        <Copy>{errorText("FORBIDDEN")}</Copy>
      </Page>
    )
  return <EditorForm {...props} existing={result.data} />
}

function initialSpan(shift?: Shift): Span {
  if (!shift) return { startLocal: "", endLocal: "" }
  const start = zonedEditValue(shift.startsAt, shift.location.zone)
  const end = zonedEditValue(shift.endsAt, shift.location.zone)
  return { startLocal: start.local, endLocal: end.local, startOffset: start.offset, endOffset: end.offset }
}

function previewTime(span: Span, location?: Location) {
  const parsed = spanInput.safeParse(span)
  if (!location || !parsed.success) return {}
  try {
    return { elapsed: resolveShiftTime(parsed.data, location.zone).elapsedMinutes }
  } catch (error) {
    if (error instanceof ShiftTimeError) return { error }
    throw error
  }
}

function EditorForm({ existing, navigation }: EditorProps & { existing?: Shift }) {
  const { token, user } = useAccess()
  const client = useQueryClient()
  const roster = useQuery({
    queryKey: ["roster"],
    enabled: !existing,
    queryFn: ({ signal }) => api("/v1/roster", rosterResult, { token, signal }),
  })
  const command = useCommand(token)
  const [revision] = useState(existing?.revision)
  const [locationId, setLocationId] = useState(existing?.location.id ?? user.locations[0]?.id ?? "")
  const [employeeId, setEmployeeId] = useState(existing?.employee.id ?? "")
  const [span, setSpan] = useState(() => initialSpan(existing))
  const [invalid, setInvalid] = useState<string[]>([])
  const location = existing?.location ?? user.locations.find((item) => item.id === locationId)
  const members = roster.data?.filter((member) => member.locationId === locationId && !member.revoked) ?? []
  const preview = previewTime(span, location)

  async function save() {
    const parsed = spanInput.safeParse(span)
    setInvalid(parsed.success ? [] : parsed.error.issues.map(({ path }) => String(path[0])))
    if (!parsed.success || !location || !employeeId || preview.error) return
    const payload = existing
      ? { ...parsed.data, expectedRevision: revision }
      : { ...parsed.data, employeeId, locationId }
    const route = existing ? `/v1/shifts/${existing.id}/draft` : "/v1/shifts"
    const reply = await command.run(route, shiftSchema, payload)
    if (!reply) return
    client.setQueryData(["shift", reply.id], reply)
    await client.invalidateQueries({ queryKey: ["schedule"] })
    if (existing) navigation.goBack()
    else navigation.replace("Shift", { id: reply.id })
  }

  return (
    <Page>
      <Copy kind="title">{text(existing ? "nav.editShift" : "nav.newShift")}</Copy>
      {!existing && (
        <Panel>
          <Copy kind="section">{text("shift.place")}</Copy>
          {user.locations.map((item) => (
            <Action
              key={item.id}
              label={item.name}
              kind="secondary"
              selected={locationId === item.id}
              onPress={() => {
                setLocationId(item.id)
                setEmployeeId("")
              }}
            />
          ))}
          <Copy kind="section">{text("shift.employee")}</Copy>
          {roster.isLoading && <Busy />}
          {roster.isSuccess && !members.length && <Copy>{text("shift.noStaff")}</Copy>}
          <Feedback error={roster.error} retry={() => void roster.refetch()} />
          {members.map((member) => (
            <Action
              key={member.id}
              label={member.name}
              kind="secondary"
              selected={employeeId === member.id}
              onPress={() => setEmployeeId(member.id)}
            />
          ))}
        </Panel>
      )}
      <Panel>
        {location && <Copy kind="section">{location.zone}</Copy>}
        <Copy kind="muted">{text("shift.timeHint")}</Copy>
        <Field
          label={text("shift.localStart")}
          value={span.startLocal}
          invalid={invalid.includes("startLocal")}
          onChangeText={(startLocal) => setSpan({ ...span, startLocal, startOffset: undefined })}
        />
        <Field
          label={text("shift.localEnd")}
          value={span.endLocal}
          invalid={invalid.includes("endLocal")}
          onChangeText={(endLocal) => setSpan({ ...span, endLocal, endOffset: undefined })}
        />
        {preview.error && <Copy kind="error">{errorText(preview.error.code)}</Copy>}
        {preview.error?.choices && (
          <View style={styles.wrap}>
            {preview.error.choices.map((offset) => (
              <Action
                key={offset}
                kind="secondary"
                label={text("shift.offsetValue", { offset })}
                onPress={() =>
                  setSpan({
                    ...span,
                    [preview.error?.field === "startLocal" ? "startOffset" : "endOffset"]: offset,
                  })
                }
              />
            ))}
          </View>
        )}
        {preview.elapsed !== undefined && <Copy kind="success">{duration(preview.elapsed)}</Copy>}
        <Feedback error={command.error} />
        <Action
          label={text(command.working ? "common.working" : "shift.save")}
          disabled={command.working || !location || !employeeId || Boolean(preview.error)}
          onPress={() => void save()}
        />
      </Panel>
    </Page>
  )
}
