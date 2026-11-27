import { useState } from "react"
import { useCommand } from "../../data/commands"
import { useAccess } from "../../data/session"
import {
  decideCorrection,
  type Period,
  type PeriodLine,
  proposeCorrection,
  timesheet,
} from "../../domain/timesheets"
import { text } from "../../shared/content"
import { Action, Copy, Feedback, Field, Panel } from "../../shared/ui"
import { clockTime } from "../clock/clock-card"

export function CorrectionForm({
  period,
  line,
  reload,
}: {
  period: Period
  line: PeriodLine
  reload: (period: Period) => void
}) {
  const { token } = useAccess()
  const [startsAt, setStart] = useState(line.startsAt)
  const [endsAt, setEnd] = useState(line.endsAt)
  const [reason, setReason] = useState("")
  const [invalid, setInvalid] = useState(false)
  const command = useCommand(token)

  async function propose() {
    const result = proposeCorrection.safeParse({
      expectedRevision: period.revision,
      entryId: line.entryId,
      startsAt,
      endsAt,
      reason,
    })
    setInvalid(!result.success)
    if (!result.success) return
    const saved = await command.run(`/v1/timesheets/${period.id}/corrections`, timesheet, result.data)
    if (saved) reload(saved)
  }

  return (
    <Panel>
      <Copy kind="section">{text("period.correction")}</Copy>
      <Copy kind="muted">{text("period.correctionHelp")}</Copy>
      <Field label={text("period.startUtc")} value={startsAt} onChangeText={setStart} invalid={invalid} />
      <Field label={text("period.endUtc")} value={endsAt} onChangeText={setEnd} invalid={invalid} />
      <Field
        label={text("period.reason")}
        value={reason}
        onChangeText={setReason}
        invalid={invalid}
        maxLength={240}
      />
      <Feedback error={command.error} />
      <Action label={text("period.propose")} disabled={command.working} onPress={() => void propose()} />
    </Panel>
  )
}

export function CorrectionCard({
  proposal,
  period,
  current,
  reload,
}: {
  proposal: Period["corrections"][number]
  period: Period
  current: boolean
  reload: (period: Period) => void
}) {
  const { token, user } = useAccess()
  const [reason, setReason] = useState("")
  const [invalid, setInvalid] = useState(false)
  const command = useCommand(token)
  const canReview =
    !proposal.review && current && user.member.role === "supervisor" && user.member.id !== proposal.proposerId
  const applicable = proposal.revision === period.revision && period.state !== "submitted"

  async function decide(decision: "approved" | "returned") {
    const result = decideCorrection.safeParse({ expectedRevision: period.revision, decision, reason })
    setInvalid(!result.success)
    if (!result.success) return
    const response = await command.run(
      `/v1/timesheets/${period.id}/corrections/${proposal.id}/review`,
      timesheet,
      result.data,
    )
    if (response) reload(response)
  }

  return (
    <Panel>
      <Copy kind="section">{text("period.correction")}</Copy>
      <Copy>{clockTime(proposal.startsAt, period.location.zone)}</Copy>
      <Copy>{clockTime(proposal.endsAt, period.location.zone)}</Copy>
      <Copy>{proposal.reason}</Copy>
      <Copy kind="muted">
        {proposal.review ? text(`period.state.${proposal.review.decision}`) : text("clock.awaiting")}
      </Copy>
      {proposal.review && <Copy>{proposal.review.reason}</Copy>}
      {canReview && (
        <>
          <Field
            label={text("period.reason")}
            value={reason}
            onChangeText={setReason}
            invalid={invalid}
            maxLength={240}
          />
          <Feedback error={command.error} />
          <Action
            label={text("period.acceptCorrection")}
            disabled={!applicable || command.working}
            onPress={() => void decide("approved")}
          />
          <Action
            kind="secondary"
            label={text("period.return")}
            disabled={command.working}
            onPress={() => void decide("returned")}
          />
        </>
      )}
    </Panel>
  )
}
