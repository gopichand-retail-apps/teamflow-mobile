import { randomUUID } from "node:crypto"
import { type ClockEntry, type ClockReceipt, type Punch, observationInput } from "../src/domain/clock.ts"
import type { Location } from "../src/domain/contracts.ts"
import { recordObservation } from "./clock-observations.ts"
import { dateNow, lockTimeSubject, openEntry, ownEntry } from "./clock-store.ts"
import { audit, type Command, runCommand } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { scopedLocation } from "./directory.ts"
import { conflict, missing, pgCode } from "./failure.ts"
import { type Actor, requireRole } from "./identity.ts"

type PunchContext = { location: Location; command: Command; receivedAt: Date }
type In = Extract<Punch, { kind: "clock_in" }>
type Out = Extract<Punch, { entryId: string }>
type OnlinePunch = In | Out
type Delivery = { operationId: string; correlationId: string } & (
  | { forReview: true; punch: Punch }
  | { forReview: false; punch: OnlinePunch }
)

async function clockIn(tx: Transaction, actor: Actor, punch: In, context: PunchContext) {
  if (await openEntry(tx, actor)) throw conflict("CLOCK_ALREADY_IN", "An open time entry already exists.")
  const { location, command, receivedAt } = context
  const result = await tx.query<{ id: string; revision: number }>(
    `SELECT id, visible_revision AS revision FROM shifts
       WHERE business_id = $1 AND employee_id = $2 AND location_id = $3
        AND published_start <= $4 AND published_end > $4 LIMIT 1`,
    [actor.businessId, actor.memberId, location.id, receivedAt],
  )
  const shift = result.rows[0]
  if (!shift && !punch.reason) throw conflict("CLOCK_REASON_REQUIRED", "Enter a reason for an unscheduled punch.")
  const id = randomUUID()
  await tx.query(
    `INSERT INTO time_entries (business_id,id,employee_id,location_id,zone,shift_id,shift_revision,
       exception_reason,started_at,start_captured_at,start_operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      actor.businessId,
      id,
      actor.memberId,
      location.id,
      location.zone,
      shift?.id ?? null,
      shift?.revision ?? null,
      shift ? null : punch.reason,
      receivedAt,
      punch.capturedAt,
      command.operationId,
    ],
  )
  return id
}

async function clockOut(tx: Transaction, actor: Actor, punch: Out, context: PunchContext) {
  const current = await ownEntry(tx, actor, punch.entryId)
  if (!current || current.location.id !== punch.locationId) throw missing()
  if (current.endedAt || current.version !== punch.expectedRevision) {
    throw conflict("CLOCK_STALE", "The time entry changed. Refresh before clocking out.")
  }
  if (context.receivedAt.getTime() <= Date.parse(current.startedAt)) {
    throw conflict("CLOCK_TIME_ORDER", "The server clock has not advanced. Try again.")
  }
  const changed = await tx.query(
    `UPDATE time_entries SET ended_at = $4, end_captured_at = $5, end_operation_id = $6, version = version + 1
       WHERE business_id = $1 AND employee_id = $2 AND id = $3 AND version = $7 AND ended_at IS NULL`,
    [
      actor.businessId,
      actor.memberId,
      punch.entryId,
      context.receivedAt,
      punch.capturedAt,
      context.command.operationId,
      punch.expectedRevision,
    ],
  )
  if (!changed.rowCount) throw conflict("CLOCK_STALE", "The time entry changed. Refresh before clocking out.")
  return punch.entryId
}

function confirmed(entry: ClockEntry, punch: Punch, time: Date): ClockReceipt {
  const receivedAt = time.toISOString()
  return {
    outcome: "confirmed",
    source: "server",
    kind: punch.kind,
    entry,
    effectiveAt: receivedAt,
    capturedAt: punch.capturedAt,
    receivedAt,
  }
}

async function applyPunch(
  tx: Transaction,
  actor: Actor,
  punch: OnlinePunch,
  context: PunchContext,
): Promise<ClockReceipt> {
  const { command, receivedAt } = context
  let id: string
  try {
    if (punch.kind === "clock_in") id = await clockIn(tx, actor, punch, context)
    else id = await clockOut(tx, actor, punch, context)
  } catch (error) {
    if (pgCode(error) === "23P01" || pgCode(error) === "23505") {
      throw conflict("CLOCK_ALREADY_IN", "The proposed interval overlaps an existing time entry.")
    }
    throw error
  }
  const entry = await ownEntry(tx, actor, id)
  if (!entry) throw missing()
  await audit(tx, actor, {
    action: `clock.${punch.kind}`,
    target: id,
    revision: entry.version,
    correlationId: command.correlationId,
  })
  return confirmed(entry, punch, receivedAt)
}

export async function processPunch(tx: Transaction, actor: Actor, input: Delivery) {
  requireRole(actor, "staff")
  const { punch, operationId, correlationId } = input
  const location = await scopedLocation(tx, actor, punch.locationId)
  // Normalize both delivery routes to one receipt. A late online write and review retry cannot both commit.
  const command = { operationId, correlationId, route: "clock.punch", input: observationInput.parse(punch) }
  return runCommand(tx, actor, command, async () => {
    await lockTimeSubject(tx, actor, actor.memberId)
    const receivedAt = await dateNow(tx)
    if (input.forReview) return recordObservation(tx, actor, { punch, command, receivedAt })
    return applyPunch(tx, actor, input.punch, { location, command, receivedAt })
  })
}
