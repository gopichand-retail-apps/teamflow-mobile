import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Alert } from "react-native"
import { api } from "../../data/api"
import { useCommand } from "../../data/commands"
import { useAccess } from "../../data/session"
import {
  reconciliationQueue,
  reconciliationReceipt,
  type ReconciliationItem,
  resolutionInput,
} from "../../domain/clock"
import { text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel } from "../../shared/ui"
import { clockTime, ObservationDetails } from "./clock-card"

function ReviewCard({ item, refresh }: { item: ReconciliationItem; refresh: () => Promise<unknown> }) {
  const { user, token } = useAccess()
  const independent = user.member.id !== item.employee.id
  const [reason, setReason] = useState("")
  const [invalid, setInvalid] = useState(false)
  const command = useCommand(token)

  function confirm(outcome: "accepted" | "excluded", includeStart?: boolean) {
    const request = resolutionInput.safeParse({ reason, outcome, ...(includeStart ? { includeStart } : {}) })
    setInvalid(!request.success)
    if (!request.success) return
    const action = outcome === "accepted" ? "acceptPair" : includeStart ? "excludePair" : "excludePunch"
    Alert.alert(text(`clock.${action}`), text(`clock.confirm.${action}`), [
      { text: text("common.dismiss"), style: "cancel" },
      {
        text: text("common.confirm"),
        onPress: async () => {
          const receipt = await command.run(
            `/v1/observations/${item.id}/reconcile`,
            reconciliationReceipt,
            request.data,
          )
          if (receipt) await refresh()
        },
      },
    ])
  }

  return (
    <Panel>
      <Copy kind="section">{item.employee.name}</Copy>
      {item.start && (
        <>
          <Copy>{text("clock.kind.clock_in")}</Copy>
          <Copy kind="muted">
            {text("clock.captured", { time: clockTime(item.start.capturedAt, item.location.zone) })}
          </Copy>
          <Copy kind="muted">
            {text("clock.received", { time: clockTime(item.start.receivedAt, item.location.zone) })}
          </Copy>
          <Copy>{text(`clock.discrepancy.${item.start.discrepancy}`)}</Copy>
          {item.start.note && <Copy>{item.start.note}</Copy>}
        </>
      )}
      <ObservationDetails item={item} />
      {!independent && <Copy kind="warning">{text("clock.independentReview")}</Copy>}
      <Field
        editable={independent && !command.working}
        label={text("clock.reviewReason")}
        value={reason}
        onChangeText={setReason}
        invalid={invalid}
        maxLength={240}
      />
      <Feedback error={command.error} />
      {item.start && (
        <>
          <Action
            label={text("clock.acceptPair")}
            onPress={() => confirm("accepted")}
            disabled={!independent || command.working}
          />
          <Action
            kind="secondary"
            label={text("clock.excludePair")}
            onPress={() => confirm("excluded", true)}
            disabled={!independent || command.working}
          />
        </>
      )}
      <Action
        kind="secondary"
        label={text("clock.excludePunch")}
        onPress={() => confirm("excluded")}
        disabled={!independent || command.working}
      />
    </Panel>
  )
}

export function ClockReviewScreen() {
  const { token } = useAccess()
  const result = useQuery({
    queryKey: ["clock-review"],
    queryFn: ({ signal }) => api("/v1/clock/reconciliation", reconciliationQueue, { token, signal }),
  })
  return (
    <Page>
      <Copy kind="title">{text("clock.worklist")}</Copy>
      <Copy>{text("clock.reviewHelp")}</Copy>
      {result.isLoading && <Busy />}
      <Feedback error={result.error} retry={() => void result.refetch()} />
      {result.isSuccess && !result.data.length && (
        <Panel>
          <Copy>{text("clock.reviewEmpty")}</Copy>
        </Panel>
      )}
      {result.data?.map((item) => (
        <ReviewCard key={item.id} item={item} refresh={result.refetch} />
      ))}
      <Action kind="secondary" label={text("common.refresh")} onPress={() => void result.refetch()} />
    </Page>
  )
}
