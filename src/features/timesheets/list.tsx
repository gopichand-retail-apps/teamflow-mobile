import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { View } from "react-native"
import { api } from "../../data/api"
import { useCommand } from "../../data/commands"
import { useAccess } from "../../data/session"
import { lastClosedWeek, periodList, submitPeriod, timesheet } from "../../domain/timesheets"
import type { Routes } from "../../navigation"
import { text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel, styles } from "../../shared/ui"

export function TimesheetsScreen({ navigation }: NativeStackScreenProps<Routes, "Timesheets">) {
  const { user, token } = useAccess()
  const result = useQuery({
    queryKey: ["periods"],
    queryFn: ({ signal }) => api("/v1/timesheets", periodList, { token, signal }),
  })
  const [selected, setSelected] = useState(user.locations[0]?.id)
  const location = user.locations.find((item) => item.id === selected)
  const [date, setDate] = useState(() => lastClosedWeek(location?.zone ?? "UTC"))
  const [invalid, setInvalid] = useState(false)
  const command = useCommand(token)

  async function submit() {
    const input = submitPeriod.safeParse({ locationId: selected, weekStart: date, expectedRevision: 0 })
    setInvalid(!input.success)
    if (!input.success) return
    const received = await command.run("/v1/timesheets", timesheet, input.data)
    if (!received) return
    await result.refetch()
    navigation.navigate("Timesheet", { id: received.id })
  }

  return (
    <Page>
      <Copy kind="title">{text("period.title")}</Copy>
      {user.member.role === "staff" && (
        <Panel>
          <Copy kind="section">{text("period.submitHeading")}</Copy>
          <Copy kind="muted">{text("period.weekHelp")}</Copy>
          <View style={styles.wrap}>
            {user.locations.map((item) => (
              <Action
                key={item.id}
                label={item.name}
                kind="secondary"
                selected={item.id === selected}
                onPress={() => {
                  setSelected(item.id)
                  setDate(lastClosedWeek(item.zone))
                }}
              />
            ))}
          </View>
          <Field label={text("period.weekInput")} value={date} onChangeText={setDate} invalid={invalid} />
          <Feedback error={command.error} />
          <Action
            label={text("period.submit")}
            disabled={!selected || command.working}
            onPress={() => void submit()}
          />
        </Panel>
      )}
      <Feedback error={result.error} retry={() => void result.refetch()} />
      {result.isLoading && <Busy />}
      {result.isSuccess && result.data.length === 0 && (
        <Panel>
          <Copy>{text("period.empty")}</Copy>
        </Panel>
      )}
      {result.data?.map((item) => (
        <Panel key={item.id}>
          <Copy kind="section">{text("period.week", { date: item.weekStart })}</Copy>
          <Copy>{text("common.pair", { first: item.employee.name, second: item.location.name })}</Copy>
          <Copy>
            {text("period.status", { state: text(`period.state.${item.state}`), revision: item.revision })}
          </Copy>
          <Action
            kind="secondary"
            label={text("period.view")}
            onPress={() => navigation.navigate("Timesheet", { id: item.id })}
          />
        </Panel>
      ))}
      <Action kind="secondary" label={text("common.refresh")} onPress={() => void result.refetch()} />
    </Page>
  )
}
