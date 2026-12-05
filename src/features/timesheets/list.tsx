import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { FlatList, View } from "react-native"
import { api } from "../../data/api"
import { scopeChanged } from "./pages"
import { useCommand } from "../../data/commands"
import { useAccess } from "../../data/session"
import {
  lastClosedWeek,
  type PeriodFilter,
  periodFilters,
  periodListPath,
  periodPage,
  submitPeriod,
  timesheet,
} from "../../domain/timesheets"
import type { Routes } from "../../navigation"
import { text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Panel, styles } from "../../shared/ui"

export function TimesheetsScreen({ navigation }: NativeStackScreenProps<Routes, "Timesheets">) {
  const { user, token } = useAccess()
  const client = useQueryClient()
  const [filter, setFilter] = useState<PeriodFilter>("all")
  const result = useInfiniteQuery({
    queryKey: ["periods", user.business.id, user.member.id, user.locations.map((location) => location.id), filter],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => api(periodListPath(filter, pageParam), periodPage, { token, signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
  const restricted = scopeChanged(result.error)
  const periods = restricted ? [] : (result.data?.pages.flatMap((page) => page.periods) ?? [])
  const reset = () => client.resetQueries({ queryKey: ["periods"] })
  const loadOlder = () => void result.fetchNextPage({ cancelRefetch: false })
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
    await reset()
    navigation.navigate("Timesheet", { id: received.id })
  }

  const header = (
    <>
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
      <View style={styles.wrap} accessibilityLabel={text("period.filterHeading")}>
        {periodFilters(user.member.role).map((item) => (
          <Action
            key={item}
            label={text(item === "all" ? "period.filter.all" : `period.state.${item}`)}
            kind="secondary"
            selected={item === filter}
            onPress={() => setFilter(item)}
          />
        ))}
      </View>
      {result.isLoading && <Busy />}
      {result.isSuccess && periods.length === 0 && (
        <Panel>
          <Copy>{text(filter === "all" ? "period.empty" : "period.emptyFiltered")}</Copy>
        </Panel>
      )}
    </>
  )
  return (
    <FlatList
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
      data={periods}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={header}
      ListFooterComponent={
        <View style={styles.stack}>
          <Feedback
            error={result.error}
            retry={!result.isFetchNextPageError || restricted ? () => void reset() : undefined}
          />
          {!restricted && result.hasNextPage && (
            <Action
              kind="secondary"
              label={text(
                result.isFetchingNextPage
                  ? "common.working"
                  : result.isFetchNextPageError
                    ? "common.retry"
                    : "period.more",
              )}
              disabled={result.isFetching}
              onPress={loadOlder}
            />
          )}
          <Action
            kind="secondary"
            label={text("common.refresh")}
            disabled={result.isFetching}
            onPress={() => void reset()}
          />
        </View>
      }
      renderItem={({ item }) => (
        <Panel>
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
      )}
    />
  )
}
