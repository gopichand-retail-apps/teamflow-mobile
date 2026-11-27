import { randomUUID } from "node:crypto"
import type { z } from "zod"
import type { decideCorrection, proposeCorrection } from "../src/domain/timesheets.ts"
import { audit } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { conflict, forbidden, missing } from "./failure.ts"
import type { Actor } from "./identity.ts"
import { appendPeriod, findCorrection, lockPeriod, readPeriod } from "./timesheet-store.ts"
import { checkReady, periodScope } from "./timesheets.ts"

export async function propose(
  tx: Transaction,
  actor: Actor,
  input: z.infer<typeof proposeCorrection> & { periodId: string; correlationId: string },
) {
  const period = await lockPeriod(tx, actor, input.periodId)
  if (period.revision !== input.expectedRevision || period.state === "submitted") {
    throw conflict("PERIOD_STALE", "Complete the current review before proposing a correction.")
  }
  const line = period.intervals.find((interval) => interval.entryId === input.entryId)
  if (!line) throw missing()
  const start = Date.parse(input.startsAt)
  const end = Date.parse(input.endsAt)
  if (
    start >= end ||
    start < Date.parse(line.originalStart) ||
    end > Date.parse(line.originalEnd) ||
    start >= Date.parse(period.to)
  ) {
    throw conflict("CORRECTION_BOUNDS", "The revision must stay within the original recorded interval.")
  }
  if (start === Date.parse(line.startsAt) && end === Date.parse(line.endsAt)) {
    throw conflict("CORRECTION_NO_CHANGE", "Enter a changed interval.")
  }
  const id = randomUUID()
  await tx.query(
    `INSERT INTO timesheet_corrections
      (business_id,timesheet_id,id,revision,entry_id,proposer_id,start_at,end_at,reason)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      actor.businessId,
      period.id,
      id,
      period.revision,
      line.entryId,
      actor.memberId,
      input.startsAt,
      input.endsAt,
      input.reason,
    ],
  )
  await audit(tx, actor, {
    action: "timesheet.correction_proposed",
    target: id,
    revision: period.revision,
    correlationId: input.correlationId,
  })
  return readPeriod(tx, actor, period.id)
}

export async function decide(
  tx: Transaction,
  actor: Actor,
  input: z.infer<typeof decideCorrection> & { periodId: string; correctionId: string; correlationId: string },
) {
  const period = await lockPeriod(tx, actor, input.periodId)
  const proposal = await findCorrection(tx, actor, input)
  if ([proposal.proposerId, period.employee.id].includes(actor.memberId)) throw forbidden()
  if (proposal.reviewed || input.expectedRevision !== period.revision) {
    throw conflict("PERIOD_STALE", "Refresh the period and compare its current state.")
  }
  if (input.decision === "approved") {
    if (proposal.revision !== period.revision || period.state === "submitted") {
      throw conflict("PERIOD_STALE", "This correction needs a new proposal for the latest revision.")
    }
    await checkReady(tx, actor, periodScope(period))
    const intervals = period.intervals.map((line) =>
      line.entryId === proposal.entryId
        ? { ...line, startsAt: proposal.startsAt.toISOString(), endsAt: proposal.endsAt.toISOString() }
        : line,
    )
    await appendPeriod(tx, actor, { id: period.id, number: period.revision + 1, intervals })
  }
  await tx.query(
    `INSERT INTO timesheet_correction_reviews
      (business_id,timesheet_id,correction_id,proposer_id,reviewer_id,decision,reason)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [actor.businessId, period.id, proposal.id, proposal.proposerId, actor.memberId, input.decision, input.reason],
  )
  await audit(tx, actor, {
    action: `timesheet.correction_${input.decision}`,
    target: proposal.id,
    revision: period.revision,
    correlationId: input.correlationId,
  })
  return readPeriod(tx, actor, period.id)
}
