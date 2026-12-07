import { useState } from "react"
import { Alert, View } from "react-native"
import { ApiError } from "../../data/api"
import { useAccess } from "../../data/session"
import { type ReconciledObservation, type Punch, note } from "../../domain/clock"
import type { Shift } from "../../domain/contracts"
import { errorText, text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Panel, styles } from "../../shared/ui"
import { useClock } from "./use-clock"

export function clockTime(instant: string, zone: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    timeZoneName: "shortOffset",
    timeZone: zone,
  }).format(new Date(instant))
}

export function ObservationDetails({ item }: { item: ReconciledObservation }) {
  return (
    <View style={styles.stack}>
      <Copy>{text(`clock.kind.${item.kind}`)}</Copy>
      <Copy>{item.location.name}</Copy>
      <Copy kind="muted">{text("clock.captured", { time: clockTime(item.capturedAt, item.location.zone) })}</Copy>
      <Copy kind="muted">{text("clock.received", { time: clockTime(item.receivedAt, item.location.zone) })}</Copy>
      <Copy kind={item.decision?.outcome === "accepted" ? "success" : item.decision ? "muted" : "warning"}>
        {text(item.decision ? `clock.resolution.${item.decision.outcome}` : "clock.awaiting")}
      </Copy>
      <Copy>{text(`clock.discrepancy.${item.discrepancy}`)}</Copy>
      {item.note && <Copy>{item.note}</Copy>}
      {item.decision && <Copy>{item.decision.reason}</Copy>}
    </View>
  )
}

function waitingClockIn(
  pending: ReturnType<typeof useClock>["pending"],
  observations: ReconciledObservation[] = [],
) {
  const local = pending?.filter((row) => !row.rejected) ?? []
  const resolved = new Set([
    ...observations.flatMap((row) => (row.dependsOn ? [row.dependsOn] : [])),
    ...local.flatMap(({ punch }) => ("dependsOn" in punch ? [punch.dependsOn] : [])),
  ])
  const candidate = local.findLast((row) => row.punch.kind === "clock_in" && !resolved.has(row.operationId))
  if (candidate) return { id: candidate.operationId, location: candidate.punch.locationId }
  const received = observations.find(
    (row) => row.kind === "clock_in" && !row.decision && !resolved.has(row.operationId),
  )
  return received ? { id: received.operationId, location: received.location.id } : undefined
}

export function ClockCard({ next }: { next?: Shift }) {
  const { user } = useAccess()
  const clock = useClock()
  const [selected, setSelected] = useState<string>()
  const [reason, setReason] = useState("")
  const [invalid, setInvalid] = useState(false)
  const live = clock.snapshot.data
  const open = live?.open
  const pending = clock.pending ?? []
  const offline = clock.snapshot.isError || (clock.error instanceof ApiError && clock.error.status === 0)
  const waiting = waitingClockIn(pending, live?.observations)
  const location =
    user.locations.find(
      (item) => item.id === (open?.location.id ?? waiting?.location ?? selected ?? next?.location.id),
    ) ?? user.locations[0]
  const closing = Boolean(open || waiting)
  const outstandingClose = pending.some(
    ({ punch, rejected }) =>
      !rejected && punch.kind === "clock_out" && "entryId" in punch && punch.entryId === open?.id,
  )
  const onSchedule =
    next?.location.id === location?.id &&
    Date.parse(next?.startsAt ?? "") <= Date.now() &&
    Date.parse(next?.endsAt ?? "") > Date.now()
  const needsReason = !closing && !onSchedule && !offline
  const ready = clock.deviceReady && (clock.snapshot.isSuccess || clock.snapshot.isError)

  function capture(locationId: string, forReview: boolean) {
    const capturedAt = new Date().toISOString()
    let punch: Punch
    if (open) {
      punch = { kind: "clock_out", capturedAt, locationId, entryId: open.id, expectedRevision: open.version }
    } else if (waiting) {
      punch = { kind: "clock_out", capturedAt, locationId, dependsOn: waiting.id }
    } else {
      const input = note.safeParse(reason)
      if (needsReason && !forReview && !input.success) {
        setInvalid(true)
        return
      }
      punch = { kind: "clock_in", capturedAt, locationId, ...(input.success ? { reason: input.data } : {}) }
    }
    setInvalid(false)
    void clock.run(punch, !forReview && !waiting)
  }

  function confirm() {
    if (!location) return
    const forReview = offline || Boolean(waiting && !open)
    Alert.alert(
      text(closing ? "clock.out" : "clock.in"),
      text(forReview ? "clock.confirmOffline" : "clock.confirm", { location: location.name }),
      [
        { text: text("common.dismiss"), style: "cancel" },
        { text: text("common.confirm"), onPress: () => capture(location.id, forReview) },
      ],
    )
  }

  const last = live?.entries[0]
  return (
    <Panel>
      <Copy kind="section">{text("clock.title")}</Copy>
      {!ready && !clock.error && <Busy />}
      <Feedback error={clock.error} />
      {offline && <Copy kind="warning">{text("clock.connection")}</Copy>}
      <Copy>{text(open ? "clock.active" : live ? "clock.inactive" : "clock.unknown")}</Copy>
      {last && (
        <Copy kind="success">
          {text("clock.confirmed", {
            time: clockTime(last.endedAt ?? last.startedAt, last.location.zone),
          })}
        </Copy>
      )}
      {location && <Copy kind="muted">{location.name}</Copy>}
      {!closing && user.locations.length > 1 && (
        <View style={styles.wrap}>
          {user.locations.map((option) => (
            <Action
              key={option.id}
              kind="secondary"
              label={option.name}
              selected={option.id === location?.id}
              onPress={() => setSelected(option.id)}
            />
          ))}
        </View>
      )}
      {needsReason && (
        <Field
          label={text("clock.reason")}
          value={reason}
          onChangeText={setReason}
          invalid={invalid}
          maxLength={240}
        />
      )}
      <Action
        label={text(closing ? "clock.out" : "clock.in")}
        onPress={confirm}
        disabled={!location || !ready || clock.busy || outstandingClose}
      />
      <Action
        kind="secondary"
        label={text("clock.sync")}
        onPress={() => void clock.run()}
        disabled={clock.busy || !ready}
      />
      {pending.map(({ operationId, punch, rejected }) => (
        <View key={operationId} style={styles.stack}>
          <Copy kind={rejected ? "error" : "warning"}>
            {text(rejected ? "clock.savedRecord" : "clock.queued", {
              kind: text(`clock.kind.${punch.kind}`),
              time: clockTime(
                punch.capturedAt,
                user.locations.find((item) => item.id === punch.locationId)?.zone ?? "UTC",
              ),
            })}
          </Copy>
          {rejected && (
            <>
              <Copy kind="error">{errorText(rejected)}</Copy>
              <Action
                kind="secondary"
                label={text("clock.discardRejected")}
                onPress={() =>
                  Alert.alert(text("clock.discardRejected"), text("clock.rejectedDiscard"), [
                    { text: text("common.dismiss"), style: "cancel" },
                    {
                      text: text("clock.discardRejected"),
                      style: "destructive",
                      onPress: () => void clock.dismiss(operationId),
                    },
                  ])
                }
              />
            </>
          )}
        </View>
      ))}
      {live?.observations.slice(0, 3).map((item) => (
        <ObservationDetails key={item.id} item={item} />
      ))}
    </Panel>
  )
}
