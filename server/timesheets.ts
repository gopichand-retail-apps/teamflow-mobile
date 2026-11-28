import { randomUUID } from "node:crypto"
import type { z } from "zod"
import {
  type Period,
  type PeriodLine,
  type reviewPeriod,
  type submitPeriod,
  weekWindow,
} from "../src/domain/timesheets.ts"
import { lockTimeSubject } from "./clock-store.ts"
import { audit } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { scopedLocation } from "./directory.ts"
import { conflict, forbidden } from "./failure.ts"
import type { Actor } from "./identity.ts"
import {
  appendPeriod,
  blockers,
  lockPeriod,
  periodLines,
  type PeriodScope,
  readPeriod,
} from "./timesheet-store.ts"

export async function checkReady(tx: Transaction, actor: Actor, scope: PeriodScope) {
  const status = await blockers(tx, actor, scope)
  if (status?.open) throw conflict("PERIOD_OPEN_ENTRY", "A time entry is still open.")
  if (status?.observations) throw conflict("PERIOD_OBSERVATIONS", "A clock observation needs review.")
}

export const periodScope = (period: Period): PeriodScope => ({
  employeeId: period.employee.id,
  locationId: period.location.id,
  from: period.from,
  to: period.to,
})

function mergeIntervals(lines: PeriodLine[], current: Period | undefined) {
  const prior = new Map(current?.intervals.map((line) => [line.entryId, line]))
  return lines.map((line) => prior.get(line.entryId) ?? line)
}

export async function submit(
  tx: Transaction,
  actor: Actor,
  input: z.infer<typeof submitPeriod>,
  correlationId: string,
) {
  const location = await scopedLocation(tx, actor, input.locationId)
  const window = weekWindow(input.weekStart, location.zone)
  if (Date.parse(window.to) > Date.now())
    throw conflict("PERIOD_IN_PROGRESS", "Wait for the end of the local week.")
  await lockTimeSubject(tx, actor, actor.memberId)
  const found = await tx.query<{ id: string }>(
    "SELECT id FROM timesheets WHERE business_id=$1 AND employee_id=$2 AND location_id=$3 AND week_start=$4",
    [actor.businessId, actor.memberId, location.id, input.weekStart],
  )
  const latest = found.rows[0] ? await readPeriod(tx, actor, found.rows[0].id) : undefined
  if ((latest?.revision ?? 0) !== input.expectedRevision || (latest && latest.state !== "returned")) {
    throw conflict("PERIOD_STALE", "Refresh the period and compare its current state.")
  }
  const scope = { employeeId: actor.memberId, locationId: location.id, ...window }
  await checkReady(tx, actor, scope)
  const intervals = mergeIntervals(await periodLines(tx, actor, scope), latest)
  if (intervals.length === 0) throw conflict("PERIOD_EMPTY", "There is no closed time in this week.")
  if (intervals.length > 100)
    throw conflict("PERIOD_LIMIT", "This local period exceeds the supported entry count.")
  const id = latest?.id ?? randomUUID()
  const revision = (latest?.revision ?? 0) + 1
  if (!latest)
    await tx.query(
      `INSERT INTO timesheets (business_id,id,employee_id,location_id,week_start,zone,from_at,to_at,current_revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1)`,
      [actor.businessId, id, actor.memberId, location.id, input.weekStart, location.zone, window.from, window.to],
    )
  await appendPeriod(tx, actor, { id, number: revision, intervals })
  await audit(tx, actor, { action: "timesheet.submitted", target: id, revision, correlationId })
  return readPeriod(tx, actor, id)
}

export async function review(
  tx: Transaction,
  actor: Actor,
  input: z.infer<typeof reviewPeriod> & { id: string; correlationId: string },
) {
  const period = await lockPeriod(tx, actor, input.id)
  if (period.employee.id === actor.memberId) throw forbidden()
  if (period.revision !== input.expectedRevision || period.state !== "submitted") {
    throw conflict("PERIOD_STALE", "Refresh the period and compare its current state.")
  }
  if (input.decision === "approved") await checkReady(tx, actor, periodScope(period))
  await tx.query(
    `INSERT INTO timesheet_reviews (business_id,timesheet_id,revision,reviewer_id,decision,reason)
       VALUES ($1,$2,$3,$4,$5,$6)`,
    [actor.businessId, input.id, period.revision, actor.memberId, input.decision, input.reason],
  )
  await audit(tx, actor, {
    action: `timesheet.${input.decision}`,
    target: input.id,
    revision: period.revision,
    correlationId: input.correlationId,
  })
  return readPeriod(tx, actor, input.id)
}

export async function includeReconciledTime(
  tx: Transaction,
  actor: Actor,
  capture: { employeeId: string; locationId: string; startedAt: string },
  correlationId: string,
) {
  // The reconciliation caller already holds the employee lock shared by clock, submit and review.
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM timesheets WHERE business_id=$1 AND employee_id=$2 AND location_id=$3
       AND from_at <= $4 AND to_at > $4`,
    [actor.businessId, capture.employeeId, capture.locationId, capture.startedAt],
  )
  for (const { id } of rows) {
    const period = await readPeriod(tx, actor, id)
    if (period.state === "returned") continue // Staff resubmission rebuilds a returned week.
    const intervals = mergeIntervals(await periodLines(tx, actor, periodScope(period)), period)
    if (intervals.length > 100)
      throw conflict("PERIOD_LIMIT", "This local period exceeds the supported entry count.")
    const revision = period.revision + 1
    await appendPeriod(tx, actor, { id, number: revision, intervals })
    await audit(tx, actor, { action: "timesheet.offline_time_added", target: id, revision, correlationId })
  }
}
