import { randomUUID } from "node:crypto"
import type { ClockReceipt, Discrepancy, Observation, Punch } from "../src/domain/clock.ts"
import { dateNow, getObservation, ownEntry } from "./clock-store.ts"
import { audit, type Command } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { conflict, missing } from "./failure.ts"
import type { Actor } from "./identity.ts"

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

export async function acknowledgeObservation(
  tx: Transaction,
  actor: Actor,
  input: { current: Observation; reason: string; correlationId: string },
) {
  const { current, reason, correlationId } = input
  const decidedAt = await dateNow(tx)
  const decision = await tx.query(
    `INSERT INTO time_observation_decisions(business_id, observation_id, reviewer_id, reason, decided_at)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [actor.businessId, current.id, actor.memberId, reason, decidedAt],
  )
  if (!decision.rowCount) throw conflict("OBSERVATION_REVIEWED", "This observation has already been reviewed.")
  await audit(tx, actor, {
    action: "clock.observation_reviewed",
    target: current.id,
    correlationId,
  })
  return { ...current, decision: { reason, decidedAt: decidedAt.toISOString() } }
}
