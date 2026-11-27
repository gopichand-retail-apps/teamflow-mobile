import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { api } from "../../data/api"
import { useCommand } from "../../data/commands"
import { useAccess } from "../../data/session"
import { decisionInput, observation, type ReviewItem, reviewQueue } from "../../domain/clock"
import { text } from "../../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel } from "../../shared/ui"
import { ObservationDetails } from "./clock-card"

function ReviewCard({ item, refresh }: { item: ReviewItem; refresh: () => Promise<unknown> }) {
  const { token } = useAccess()
  const [reason, setReason] = useState("")
  const [invalid, setInvalid] = useState(false)
  const command = useCommand(token)

  async function review() {
    const request = decisionInput.safeParse({ reason })
    setInvalid(!request.success)
    if (!request.success) return
    if (await command.run(`/v1/observations/${item.id}/decision`, observation, request.data)) await refresh()
  }

  return (
    <Panel>
      <Copy kind="section">{item.employee.name}</Copy>
      <ObservationDetails item={item} />
      <Field
        label={text("clock.reviewReason")}
        value={reason}
        onChangeText={setReason}
        invalid={invalid}
        maxLength={240}
      />
      <Feedback error={command.error} />
      <Action label={text("clock.reviewAction")} onPress={() => void review()} disabled={command.working} />
    </Panel>
  )
}

export function ClockReviewScreen() {
  const { token } = useAccess()
  const result = useQuery({
    queryKey: ["clock-review"],
    queryFn: ({ signal }) => api("/v1/clock/review", reviewQueue, { token, signal }),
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
