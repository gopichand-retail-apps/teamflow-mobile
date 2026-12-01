import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Text } from "react-native"
import { api } from "../../data/api"
import { useCommand } from "../../data/commands"
import { useAccess } from "../../data/session"
import {
  correctionPage,
  csvFile,
  type Period,
  type PeriodLine,
  reviewPeriod,
  timesheet,
} from "../../domain/timesheets"
import type { Routes } from "../../navigation"
import { text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel, useTheme } from "../../shared/ui"
import { clockTime } from "../clock/clock-card"
import { CorrectionCard, CorrectionForm } from "./correction"
import { reviewPagePath, scopeChanged } from "./pages"

export function TimesheetScreen({ route, navigation }: NativeStackScreenProps<Routes, "Timesheet">) {
  const { user, token } = useAccess()
  const { id, revision } = route.params
  const client = useQueryClient()
  const result = useQuery({
    queryKey: ["period", id, revision],
    queryFn: ({ signal }) =>
      api(`/v1/timesheets/${id}${revision ? `/revisions/${revision}` : ""}`, timesheet, { token, signal }),
  })
  const [target, setTarget] = useState<PeriodLine>()
  const command = useCommand(token)
  const [reason, setReason] = useState("")
  const [invalid, setInvalid] = useState(false)
  const [csv, setCsv] = useState<{ filename: string; contents: string }>()
  const theme = useTheme()
  const period = result.data
  if (result.isPending)
    return (
      <Page>
        <Busy />
      </Page>
    )
  if (result.isError || !period)
    return (
      <Page>
        <Feedback error={result.error} retry={() => void result.refetch()} />
      </Page>
    )

  const active = revision === undefined
  const canPropose = active && user.member.role !== "admin" && period.state !== "submitted"
  function reload(updated: Period) {
    client.setQueryData(["period", id, revision], updated)
    void client.invalidateQueries({ queryKey: ["periods"] })
    void client.invalidateQueries({ queryKey: ["corrections", id] })
    setTarget(undefined)
    setReason("")
  }

  async function change(value: Period, action: "approved" | "returned") {
    const parsed = reviewPeriod.safeParse({ expectedRevision: value.revision, decision: action, reason })
    setInvalid(!parsed.success)
    if (!parsed.success) return
    const received = await command.run(`/v1/timesheets/${id}/review`, timesheet, parsed.data)
    if (received) reload(received)
  }

  async function resubmit(value: Period) {
    const received = await command.run("/v1/timesheets", timesheet, {
      locationId: value.location.id,
      weekStart: value.weekStart,
      expectedRevision: value.revision,
    })
    if (received) reload(received)
  }

  async function exportCsv(value: Period) {
    const received = await command.run(`/v1/timesheets/${id}/export`, csvFile, {
      expectedRevision: value.revision,
    })
    if (received) setCsv(received)
  }

  return (
    <Page>
      <Copy kind="title">{text("period.week", { date: period.weekStart })}</Copy>
      <Copy>{text("common.pair", { first: period.employee.name, second: period.location.name })}</Copy>
      <Copy kind="success">
        {text("period.status", { state: text(`period.state.${period.state}`), revision: period.revision })}
      </Copy>
      <Copy>
        {text("period.total", {
          hours: (period.totalMs / 3600000).toLocaleString(undefined, { maximumFractionDigits: 2 }),
        })}
      </Copy>
      {period.review && <Copy>{period.review.reason}</Copy>}
      {period.previousRevision && user.member.role !== "admin" && (
        <Action
          kind="secondary"
          label={text("period.previous")}
          onPress={() => navigation.push("Timesheet", { id, revision: period.previousRevision ?? undefined })}
        />
      )}
      <Feedback error={command.error} />
      {active && period.state === "submitted" && user.member.role === "supervisor" && (
        <Panel>
          <Field
            label={text("period.reason")}
            value={reason}
            onChangeText={setReason}
            invalid={invalid}
            maxLength={240}
          />
          <Action
            label={text("period.approve")}
            disabled={command.working}
            onPress={() => void change(period, "approved")}
          />
          <Action
            kind="secondary"
            label={text("period.return")}
            disabled={command.working}
            onPress={() => void change(period, "returned")}
          />
        </Panel>
      )}
      {active && period.state === "returned" && user.member.role === "staff" && (
        <Action label={text("period.resubmit")} disabled={command.working} onPress={() => void resubmit(period)} />
      )}
      {user.member.role === "admin" && (
        <>
          <Action
            label={text("period.export")}
            disabled={command.working}
            onPress={() => void exportCsv(period)}
          />
          {csv && (
            <Panel>
              <Copy kind="section">{csv.filename}</Copy>
              <Text selectable style={{ color: theme.ink }}>
                {csv.contents}
              </Text>
            </Panel>
          )}
        </>
      )}
      {target && <CorrectionForm period={period} line={target} reload={reload} key={target.entryId} />}
      {period.intervals.map((line) => (
        <Panel key={line.entryId}>
          <Copy kind="section">{text("period.interval")}</Copy>
          <Copy>{clockTime(line.startsAt, period.location.zone)}</Copy>
          <Copy>{clockTime(line.endsAt, period.location.zone)}</Copy>
          {(line.startsAt !== line.originalStart || line.endsAt !== line.originalEnd) && (
            <Copy kind="muted">
              {text("period.original", {
                from: clockTime(line.originalStart, period.location.zone),
                to: clockTime(line.originalEnd, period.location.zone),
              })}
            </Copy>
          )}
          {canPropose && (
            <Action kind="secondary" label={text("period.correction")} onPress={() => setTarget(line)} />
          )}
        </Panel>
      ))}
      {active && user.member.role !== "admin" && <CorrectionHistory period={period} reload={reload} />}
    </Page>
  )
}

function CorrectionHistory({ period, reload }: { period: Period; reload: (updated: Period) => void }) {
  const { token, user } = useAccess()
  const client = useQueryClient()
  const queryKey = [
    "corrections",
    period.id,
    user.business.id,
    user.member.id,
    user.locations.map((location) => location.id),
  ]
  const history = useInfiniteQuery({
    queryKey,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      api(reviewPagePath(`/v1/timesheets/${period.id}/corrections`, pageParam), correctionPage, { token, signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
  const restricted = scopeChanged(history.error)
  const proposals = restricted ? [] : (history.data?.pages.flatMap((page) => page.corrections) ?? [])
  return (
    <>
      {(proposals.length > 0 || history.isPending || history.isError) && (
        <Copy kind="section">{text("period.corrections")}</Copy>
      )}
      {history.isPending && <Busy />}
      {proposals.map((item) => (
        <CorrectionCard key={item.id} proposal={item} period={period} current reload={reload} />
      ))}
      <Feedback
        error={history.error}
        retry={
          !history.isFetchNextPageError || restricted ? () => void client.resetQueries({ queryKey }) : undefined
        }
      />
      {!restricted && history.hasNextPage && (
        <Action
          kind="secondary"
          label={text(
            history.isFetchingNextPage
              ? "common.working"
              : history.isFetchNextPageError
                ? "common.retry"
                : "period.moreCorrections",
          )}
          disabled={history.isFetching}
          onPress={() => void history.fetchNextPage({ cancelRefetch: false })}
        />
      )}
    </>
  )
}
