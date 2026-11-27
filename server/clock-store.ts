import type { ClockEntry, Observation, ReviewItem } from "../src/domain/clock.ts"
import type { Transaction } from "./db.ts"
import type { Actor } from "./identity.ts"

const entrySelect = `SELECT t.id, t.version, t.shift_id AS "shiftId", t.shift_revision AS "shiftRevision",
    t.started_at AS "startedAt", t.start_captured_at AS "startCapturedAt", t.ended_at AS "endedAt",
    t.end_captured_at AS "endCapturedAt", t.exception_reason AS "exceptionReason",
    jsonb_build_object('id', l.id, 'name', l.name, 'zone', t.zone) AS location
  FROM time_entries t JOIN locations l ON (l.business_id, l.id) = (t.business_id, t.location_id)
  WHERE t.business_id = $1 AND t.employee_id = $2`

type EntryRow = Omit<ClockEntry, "startedAt" | "startCapturedAt" | "endedAt" | "endCapturedAt"> & {
  startedAt: Date
  startCapturedAt: Date
  endedAt: Date | null
  endCapturedAt: Date | null
}

function toEntry(row: EntryRow): ClockEntry {
  return {
    ...row,
    startedAt: row.startedAt.toISOString(),
    startCapturedAt: row.startCapturedAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
    endCapturedAt: row.endCapturedAt?.toISOString() ?? null,
  }
}

const observationBase = `o.id, o.operation_id AS "operationId", o.kind, o.discrepancy, o.note,
  o.captured_at AS "capturedAt", o.received_at AS "receivedAt", o.entry_id AS "entryId", o.depends_on AS "dependsOn",
  jsonb_build_object('id', l.id, 'name', l.name, 'zone', l.zone) AS location,
  CASE WHEN d.observation_id IS NOT NULL THEN jsonb_build_object('reason', d.reason, 'decidedAt',
    to_char(d.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) END AS decision`
const observationFrom = `FROM time_observations o
  JOIN locations l ON (l.business_id, l.id) = (o.business_id, o.location_id)
  JOIN memberships m ON (m.business_id, m.id) = (o.business_id, o.employee_id)
  LEFT JOIN time_observation_decisions d ON (d.business_id, d.observation_id) = (o.business_id, o.id)`
type ObservationRow = Omit<Observation, "capturedAt" | "receivedAt"> & { capturedAt: Date; receivedAt: Date }

function toObservation<T extends ObservationRow>(row: T) {
  return { ...row, capturedAt: row.capturedAt.toISOString(), receivedAt: row.receivedAt.toISOString() }
}

export async function ownEntry(tx: Transaction, actor: Actor, id: string) {
  const result = await tx.query<EntryRow>(`${entrySelect} AND t.id = $3`, [actor.businessId, actor.memberId, id])
  return result.rows[0] ? toEntry(result.rows[0]) : null
}

export async function openEntry(tx: Transaction, actor: Actor) {
  const result = await tx.query<EntryRow>(`${entrySelect} AND t.ended_at IS NULL`, [
    actor.businessId,
    actor.memberId,
  ])
  return result.rows[0] ? toEntry(result.rows[0]) : null
}

export async function ownClock(tx: Transaction, actor: Actor) {
  const entries = await tx.query<EntryRow>(
    `${entrySelect} ORDER BY (t.ended_at IS NULL) DESC, t.started_at DESC, t.id DESC LIMIT 20`,
    [actor.businessId, actor.memberId],
  )
  const recent = await tx.query<ObservationRow>(
    `SELECT ${observationBase} ${observationFrom} WHERE o.business_id = $1 AND o.employee_id = $2
       ORDER BY o.received_at DESC, o.id DESC LIMIT 20`,
    [actor.businessId, actor.memberId],
  )
  const records = entries.rows.map(toEntry)
  const first = records[0]
  return {
    open: first && !first.endedAt ? first : null,
    entries: records,
    observations: recent.rows.map(toObservation),
  }
}

export async function getObservation(tx: Transaction, actor: Actor, id: string) {
  const result = await tx.query<ObservationRow & { employeeId: string }>(
    `SELECT ${observationBase}, o.employee_id AS "employeeId" ${observationFrom} WHERE o.business_id = $1 AND o.id = $2`,
    [actor.businessId, id],
  )
  const row = result.rows[0]
  if (!row) return null
  const { employeeId, ...record } = row
  return { employeeId, record: toObservation(record) }
}

export async function pendingReview(tx: Transaction, actor: Actor): Promise<ReviewItem[]> {
  const result = await tx.query<ObservationRow & { employee: ReviewItem["employee"] }>(
    `SELECT ${observationBase}, jsonb_build_object('id', m.id, 'name', m.name) AS employee ${observationFrom}
      WHERE o.business_id = $1 AND d.observation_id IS NULL ORDER BY o.received_at, o.id LIMIT 30`,
    [actor.businessId],
  )
  return result.rows.map(toObservation)
}

export async function dateNow(tx: Transaction) {
  const result = await tx.query<{ receivedAt: Date }>(
    `SELECT date_trunc('milliseconds', clock_timestamp()) AS "receivedAt"`,
  )
  const row = result.rows[0]
  if (!row) throw new Error("Database clock is unavailable")
  return row.receivedAt
}

export async function lockTimeSubject(tx: Transaction, actor: Actor, employeeId: string) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 2))", [`${actor.businessId}:${employeeId}`])
}
