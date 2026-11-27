import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Alert } from "react-native"
import { api } from "../data/api"
import { useCommand } from "../data/commands"
import { useAccess } from "../data/session"
import { shift as shiftSchema } from "../domain/contracts"
import type { Routes } from "../navigation"
import { text } from "../shared/content"
import { Action, Busy, Columns, Copy, Feedback, Page, Panel } from "../shared/ui"
import { formatTime } from "./schedule"

export function useShift(id?: string) {
  const { token } = useAccess()
  return useQuery({
    queryKey: ["shift", id],
    enabled: Boolean(id),
    queryFn: ({ signal }) => api(`/v1/shifts/${id}`, shiftSchema, { token, signal }),
  })
}

export function duration(minutes: number) {
  return text("shift.durationValue", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}

export function ShiftScreen({ navigation, route }: NativeStackScreenProps<Routes, "Shift">) {
  const { token, user } = useAccess()
  const result = useShift(route.params.id)
  const client = useQueryClient()
  const command = useCommand(token)
  const shift = result.data
  if (result.isPending)
    return (
      <Page>
        <Busy />
      </Page>
    )
  if (result.isError || !shift)
    return (
      <Page>
        <Feedback error={result.error} retry={() => void result.refetch()} />
      </Page>
    )

  async function change(action: "publish" | "cancel", expectedRevision: number) {
    const reply = await command.run(`/v1/shifts/${route.params.id}/${action}`, shiftSchema, { expectedRevision })
    if (reply) {
      client.setQueryData(["shift", reply.id], reply)
      await client.invalidateQueries({ queryKey: ["schedule"] })
    }
  }

  function confirm(action: "publish" | "cancel", expectedRevision: number) {
    const cancel = action === "cancel"
    Alert.alert(
      text(cancel ? "shift.confirmCancel" : "shift.confirmPublish"),
      text(cancel ? "shift.cancelBody" : "shift.publishBody"),
      [
        { text: text("common.dismiss"), style: "cancel" },
        {
          text: text(cancel ? "shift.cancel" : "shift.publish"),
          style: cancel ? "destructive" : "default",
          onPress: () => void change(action, expectedRevision),
        },
      ],
    )
  }

  const { location, previous } = shift
  return (
    <Page>
      <Copy kind="muted">
        {text("schedule.status", { status: text(`status.${shift.status}`), revision: shift.revision })}
      </Copy>
      <Copy kind="title">{location.name}</Copy>
      <Copy>{text("common.pair", { first: shift.employee.name, second: location.zone })}</Copy>
      <Columns
        left={
          <Panel>
            <Copy kind="section">{text("shift.effective")}</Copy>
            <Copy kind="muted">{text("shift.start")}</Copy>
            <Copy>{formatTime(shift.startsAt, location.zone)}</Copy>
            <Copy kind="muted">{text("shift.end")}</Copy>
            <Copy>{formatTime(shift.endsAt, location.zone)}</Copy>
            <Copy kind="success">{duration((Date.parse(shift.endsAt) - Date.parse(shift.startsAt)) / 60000)}</Copy>
          </Panel>
        }
        right={
          previous && (
            <Panel>
              <Copy kind="section">{text("shift.old")}</Copy>
              <Copy>{formatTime(previous.startsAt, location.zone)}</Copy>
              <Copy>{formatTime(previous.endsAt, location.zone)}</Copy>
            </Panel>
          )
        }
      />
      <Feedback
        error={command.error}
        retry={command.error?.code === "STALE_REVISION" ? () => void result.refetch() : undefined}
      />
      {user.member.role === "supervisor" && shift.status !== "cancelled" && (
        <>
          {shift.status === "draft" && (
            <Action
              label={text("shift.publish")}
              disabled={command.working}
              onPress={() => confirm("publish", shift.revision)}
            />
          )}
          <Action
            kind="secondary"
            label={text("nav.editShift")}
            disabled={command.working}
            onPress={() => navigation.navigate("EditShift", { id: shift.id })}
          />
          <Action
            kind="danger"
            label={text("shift.cancel")}
            disabled={command.working}
            onPress={() => confirm("cancel", shift.revision)}
          />
        </>
      )}
    </Page>
  )
}
