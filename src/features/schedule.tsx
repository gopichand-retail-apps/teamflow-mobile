import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useState } from "react"
import { FlatList, Pressable, Text, View } from "react-native"
import { api } from "../data/api"
import { ClockCard } from "./clock/clock-card"
import { useTasks } from "./tasks/data"
import { useAccess } from "../data/session"
import { type Shift, shiftPage } from "../domain/contracts"
import { scheduleWindow } from "../domain/time"
import type { Routes } from "../navigation"
import { text } from "../shared/content"
import { Action, Busy, Copy, Feedback, Page, Panel, styles, useTheme } from "../shared/ui"

export function formatTime(instant: string, zone: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "numeric",
    timeZoneName: "shortOffset",
    timeZone: zone,
  }).format(new Date(instant))
}

function dateOnly(instant: number, zone: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: zone }).format(instant)
}

function useShifts(from: string, to: string) {
  const { token } = useAccess()
  return useInfiniteQuery({
    queryKey: ["schedule", from, to],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ from, to, ...(pageParam ? { cursor: pageParam } : {}) })
      return api(`/v1/shifts?${query.toString()}`, shiftPage, { token, signal })
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    maxPages: 5,
  })
}

function ShiftCard({ shift, open }: { shift: Shift; open: () => void }) {
  const theme = useTheme()
  const tone =
    shift.status === "published" ? theme.success : shift.status === "cancelled" ? theme.danger : theme.warning
  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      style={({ pressed }) => ({
        borderStartWidth: 4,
        borderStartColor: tone,
        borderRadius: 8,
        backgroundColor: theme.surface,
        padding: 16,
        gap: 8,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Text style={{ color: tone, fontWeight: "700", fontSize: 14 }}>
        {text("schedule.status", { status: text(`status.${shift.status}`), revision: shift.revision })}
      </Text>
      <Copy kind="section">{shift.location.name}</Copy>
      <Copy>{formatTime(shift.startsAt, shift.location.zone)}</Copy>
      <Copy kind="muted">{text("common.pair", { first: shift.employee.name, second: shift.location.zone })}</Copy>
      {shift.previous && <Copy kind="warning">{text("schedule.updated")}</Copy>}
    </Pressable>
  )
}

function ScheduleLinks({
  navigation,
  current,
}: {
  navigation:
    | NativeStackScreenProps<Routes, "Today">["navigation"]
    | NativeStackScreenProps<Routes, "Schedule">["navigation"]
  current: "today" | "schedule"
}) {
  return (
    <View style={styles.wrap}>
      {current !== "today" && (
        <Action kind="secondary" label={text("nav.today")} onPress={() => navigation.replace("Today")} />
      )}
      {current !== "schedule" && (
        <Action kind="secondary" label={text("nav.schedule")} onPress={() => navigation.replace("Schedule")} />
      )}
      <Action kind="secondary" label={text("task.title")} onPress={() => navigation.navigate("Tasks")} />
      <Action kind="secondary" label={text("period.title")} onPress={() => navigation.navigate("Timesheets")} />
      <Action kind="secondary" label={text("nav.account")} onPress={() => navigation.navigate("Account")} />
    </View>
  )
}

export function TodayScreen({ navigation }: NativeStackScreenProps<Routes, "Today">) {
  const { user } = useAccess()
  const zone = user.locations[0]?.zone ?? "UTC"
  const { from, to } = scheduleWindow(zone, 0, 14)
  const result = useShifts(from, to)
  const next = result.data?.pages
    .flatMap((page) => page.shifts)
    .find((shift) => shift.status === "published" && Date.parse(shift.endsAt) > Date.now())
  return (
    <Page>
      <Copy kind="muted">{user.business.name}</Copy>
      <Copy kind="title">{text("today.greeting", { name: user.member.name })}</Copy>
      <ScheduleLinks navigation={navigation} current="today" />
      {user.member.role === "staff" && <ClockCard next={next} />}
      <Copy kind="section">{text("today.upNext")}</Copy>
      {result.isLoading && <Busy />}
      <Feedback error={result.error} retry={() => void result.refetch()} />
      {next && !result.isError && (
        <ShiftCard shift={next} open={() => navigation.navigate("Shift", { id: next.id })} />
      )}
      {result.isSuccess && !next && (
        <Panel>
          <Copy>{text("today.none")}</Copy>
        </Panel>
      )}
      {user.member.role === "staff" && <NextTask open={(id) => navigation.navigate("Task", { id })} />}
      <Panel>
        <Copy kind="section">{text("today.locations")}</Copy>
        {user.locations.map((location) => (
          <Copy key={location.id}>{text("common.pair", { first: location.name, second: location.zone })}</Copy>
        ))}
      </Panel>
    </Page>
  )
}

function NextTask({ open }: { open: (id: string) => void }) {
  const tasks = useTasks()
  const next = tasks.data?.find((item) => item.state === "assigned" || item.state === "in_progress")
  if (!next || tasks.isError) return null
  return (
    <Panel>
      <Copy kind="section">{text("task.next")}</Copy>
      <Copy>{formatTime(next.dueAt, next.location.zone)}</Copy>
      <Action kind="secondary" label={text("task.open", { title: next.title })} onPress={() => open(next.id)} />
    </Panel>
  )
}

export function ScheduleScreen({ navigation }: NativeStackScreenProps<Routes, "Schedule">) {
  const { user } = useAccess()
  const theme = useTheme()
  const supervisor = user.member.role === "supervisor"
  const [week, setWeek] = useState(0)
  const zone = user.locations[0]?.zone ?? "UTC"
  const { from, to } = scheduleWindow(zone, week)
  const result = useShifts(from, to)
  const shifts = result.isError ? [] : (result.data?.pages.flatMap((page) => page.shifts) ?? [])
  return (
    <FlatList
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.page}
      data={shifts}
      keyExtractor={(shift) => shift.id}
      renderItem={({ item }) => (
        <ShiftCard shift={item} open={() => navigation.navigate("Shift", { id: item.id })} />
      )}
      ListHeaderComponent={
        <View style={styles.stack}>
          <Copy kind="muted">{user.business.name}</Copy>
          <Copy kind="title">{text("schedule.title")}</Copy>
          <Copy kind="muted">{text(supervisor ? "schedule.supervisorSub" : "schedule.staffSub")}</Copy>
          <ScheduleLinks navigation={navigation} current="schedule" />
          {supervisor && (
            <View style={styles.wrap}>
              <Action label={text("nav.newShift")} onPress={() => navigation.navigate("EditShift", {})} />
              <Action
                kind="secondary"
                label={text("clock.worklist")}
                onPress={() => navigation.navigate("ClockReview")}
              />
            </View>
          )}
          <Panel>
            <Copy kind="section">
              {text("schedule.window", {
                from: dateOnly(Date.parse(from), zone),
                to: dateOnly(Date.parse(to) - 1, zone),
              })}
            </Copy>
            <View style={styles.wrap}>
              <Action kind="secondary" label={text("schedule.prev")} onPress={() => setWeek(week - 1)} />
              <Action
                kind="secondary"
                label={text("schedule.this")}
                disabled={week === 0}
                onPress={() => setWeek(0)}
              />
              <Action kind="secondary" label={text("schedule.next")} onPress={() => setWeek(week + 1)} />
            </View>
          </Panel>
          <Feedback error={result.error} retry={() => void result.refetch()} />
        </View>
      }
      refreshing={result.isRefetching && !result.isFetchingNextPage}
      onRefresh={() => void result.refetch()}
      ListEmptyComponent={
        result.isLoading ? (
          <Busy />
        ) : result.isSuccess ? (
          <Panel>
            <Copy kind="section">{text("schedule.empty")}</Copy>
            <Copy>{text(supervisor ? "schedule.supEmpty" : "schedule.staffEmpty")}</Copy>
          </Panel>
        ) : undefined
      }
      ListFooterComponent={
        result.hasNextPage ? (
          <Action
            kind="secondary"
            disabled={result.isFetchingNextPage}
            label={text("common.more")}
            onPress={() => void result.fetchNextPage()}
          />
        ) : undefined
      }
    />
  )
}
