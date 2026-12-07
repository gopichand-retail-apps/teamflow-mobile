import { randomUUID } from "node:crypto"
import type {
  ClockReceipt,
  Discrepancy,
  Punch,
  ReconciledObservation,
  ResolutionInput,
} from "../src/domain/clock.ts"
import { dateNow, getObservation, lockTimeSubject, observationStart, ownEntry } from "./clock-store.ts"
import { audit, type Command } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { conflict, forbidden, missing, pgCode } from "./failure.ts"
import type { Actor } from "./identity.ts"
import { includeReconciledTime } from "./timesheets.ts"

const minute = 60_000
const maxAge = 7 * 24 * 60 * minute

async function discrepancyFor(tx: Transaction, actor: Actor, punch: Punch, now: Date): Promise<Discrepancy> {
  const captured = Date.parse(punch.capturedAt)
  const elapsed = now.getTime() - captured
  if (elapsed < -5 * minute || elapsed > maxAge) return "skew"
  if (punch.kind === "clock_in") {
    const overlap = await tx.query(
      `SELECT 1 FROM time_entries WHERE business_id = $1 AND employee_id = $2
         AND tstzrange(started_at, ended_at, '[)') @> $3::timestamptz LIMIT 1`,
      [actor.businessId, actor.memberId, punch.capturedAt],
    )
    return overlap.rowCount ? "overlap" : "offline"
  }
  if ("entryId" in punch) {
    const entry = await ownEntry(tx, actor, punch.entryId)
    if (!entry || entry.location.id !== punch.locationId) return "unpaired"
    if (Date.parse(entry.startedAt) >= captured) return "reversed"
    return entry.version === punch.expectedRevision && !entry.endedAt ? "offline" : "stale"
  }
  const result = await tx.query<{ capturedAt: Date }>(
    `SELECT captured_at AS "capturedAt" FROM time_observations
       WHERE business_id = $1 AND employee_id = $2 AND operation_id = $3 AND location_id = $4 AND kind = 'clock_in'
     UNION ALL
     SELECT start_captured_at AS "capturedAt" FROM time_entries
       WHERE business_id = $1 AND employee_id = $2 AND start_operation_id = $3 AND location_id = $4`,
    [actor.businessId, actor.memberId, punch.dependsOn, punch.locationId],
  )
  if (!result.rows[0]) return "unpaired"
  return result.rows[0].capturedAt.getTime() >= captured ? "reversed" : "offline"
}

export async function recordObservation(
  tx: Transaction,
  actor: Actor,
  intent: { punch: Punch; command: Command; receivedAt: Date },
): Promise<ClockReceipt> {
  const { punch, command, receivedAt } = intent
  const id = randomUUID()
  const discrepancy = await discrepancyFor(tx, actor, punch, receivedAt)
  await tx.query(
    `INSERT INTO time_observations (business_id, id, employee_id, location_id, operation_id, kind, captured_at,
      received_at, entry_id, depends_on, expected_version, note, discrepancy)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      actor.businessId,
      id,
      actor.memberId,
      punch.locationId,
      command.operationId,
      punch.kind,
      punch.capturedAt,
      receivedAt,
      "entryId" in punch ? punch.entryId : null,
      "dependsOn" in punch ? punch.dependsOn : null,
      "expectedRevision" in punch ? punch.expectedRevision : null,
      punch.reason ?? null,
      discrepancy,
    ],
  )
  await audit(tx, actor, { action: "clock.observation", target: id, correlationId: command.correlationId })
  const observation = await getObservation(tx, actor, id)
  if (!observation) throw missing()
  return { outcome: "awaiting_review", source: "device", observation: observation.record }
}

async function acceptInterval(
  tx: Transaction,
  actor: Actor,
  input: {
    employeeId: string
    start: ReconciledObservation
    end: ReconciledObservation
    decidedAt: Date
    reason: string
  },
) {
  const { employeeId, start, end, decidedAt, reason } = input
  if (
    Date.parse(start.capturedAt) >= Date.parse(end.capturedAt) ||
    Date.parse(end.capturedAt) > decidedAt.getTime()
  ) {
    throw conflict("OBSERVATION_TIME_ORDER", "Accepted captures must be in order and in the past.")
  }
  const id = randomUUID()
  try {
    await tx.query(
      `INSERT INTO time_entries (business_id,id,employee_id,location_id,zone,version,exception_reason,
         started_at,start_captured_at,start_operation_id,ended_at,end_captured_at,end_operation_id)
       VALUES ($1,$2,$3,$4,$5,2,$6,$7,$7,$8,$9,$9,$10)`,
      [
        actor.businessId,
        id,
        employeeId,
        start.location.id,
        start.location.zone,
        reason,
        start.capturedAt,
        start.operationId,
        end.capturedAt,
        end.operationId,
      ],
    )
  } catch (error) {
    if (["23P01", "23505"].includes(pgCode(error))) {
      throw conflict("OBSERVATION_OVERLAP", "This pair overlaps time already recorded for the employee.")
    }
    throw error
  }
  return id
}

export async function reconcileObservation(
  tx: Transaction,
  actor: Actor,
  input: { observationId: string; employeeId: string; decision: ResolutionInput; correlationId: string },
) {
  const { observationId, employeeId, decision, correlationId } = input
  if (employeeId === actor.memberId) throw forbidden()
  await lockTimeSubject(tx, actor, employeeId)
  const current = await getObservation(tx, actor, observationId)
  if (!current) throw missing()
  const end = current.record
  if (end.decision) throw conflict("OBSERVATION_REVIEWED", "This observation has already been reviewed.")

  const pair = decision.outcome === "accepted" || decision.includeStart
  const start = pair ? await observationStart(tx, actor, current) : null
  if (pair && (!start || start.decision)) {
    throw conflict("OBSERVATION_PAIR_REQUIRED", "This action requires two unresolved, linked device captures.")
  }

  const decidedAt = await dateNow(tx)
  const intervalId =
    start && decision.outcome === "accepted"
      ? await acceptInterval(tx, actor, { employeeId, start, end, decidedAt, reason: decision.reason })
      : null
  const observations = start ? [start, end] : [end]
  await tx.query(
    `INSERT INTO time_observation_resolutions
       (business_id,observation_id,counterpart_id,reviewer_id,resolution,interval_id,reason,decided_at)
     SELECT $1, member.id, member.counterpart, $2, $3, $4, $5, $6
     FROM unnest($7::uuid[], $8::uuid[]) AS member(id, counterpart)`,
    [
      actor.businessId,
      actor.memberId,
      decision.outcome,
      intervalId,
      decision.reason,
      decidedAt,
      observations.map(({ id }) => id),
      start ? [end.id, start.id] : [null],
    ],
  )
  await audit(tx, actor, { action: `clock.observation_${decision.outcome}`, target: end.id, correlationId })
  if (intervalId && start) {
    await includeReconciledTime(
      tx,
      actor,
      { employeeId, locationId: start.location.id, startedAt: start.capturedAt },
      correlationId,
    )
  }
  const resolved = observations.map((observation) => {
    const common = { reason: decision.reason, decidedAt: decidedAt.toISOString() }
    const counterpartId = observation.id === end.id ? (start?.id ?? null) : end.id
    const resolution =
      intervalId && counterpartId
        ? { ...common, outcome: "accepted" as const, intervalId, counterpartId }
        : { ...common, outcome: "excluded" as const, intervalId: null, counterpartId }
    return { ...observation, decision: resolution }
  })
  return { observations: resolved }
}
