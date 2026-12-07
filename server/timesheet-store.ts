import type { z } from "zod"
import type { Period, PeriodLine, timesheetSummary } from "../src/domain/timesheets.ts"
import { lockTimeSubject } from "./clock-store.ts"
import type { Transaction } from "./db.ts"
import { missing } from "./failure.ts"
import type { Actor } from "./identity.ts"
import { durationMs } from "../src/domain/timesheets.ts"

const summary = (revision: string, decision: string) => `p.id, p.week_start::text AS "weekStart",
  ${revision} AS revision, coalesce(${decision}, 'submitted') AS state,
  jsonb_build_object('id',p.employee_id,'name',m.name) AS employee,
  jsonb_build_object('id',p.location_id,'name',l.name,'zone',p.zone) AS location`
const from = `FROM timesheets p
 JOIN locations l ON (l.business_id,l.id) = (p.business_id,p.location_id)
 JOIN memberships m ON (m.business_id,m.id) = (p.business_id,p.employee_id)
 JOIN timesheet_versions v ON (v.business_id,v.timesheet_id) = (p.business_id,p.id)
 LEFT JOIN timesheet_reviews r ON (r.business_id,r.timesheet_id,r.revision) = (v.business_id,v.timesheet_id,v.revision)
 WHERE p.business_id = $1`
const dates = `p.from_at AS "from", p.to_at AS "to", v.submitted_at AS "submittedAt",
  v.previous_revision AS "previousRevision", v.intervals,
  CASE WHEN r.revision IS NOT NULL THEN jsonb_build_object('decision',r.decision,'reason',r.reason,'decidedAt',
    to_char(r.decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) END AS review`

type PeriodRow = Omit<Period, "from" | "to" | "submittedAt" | "totalMs" | "corrections"> & {
  from: Date
  to: Date
  submittedAt: Date
}

type PageBoundary = { after?: { sort: string; id: string } }

export async function correctionList(tx: Transaction, businessId: string, id: string, paging?: PageBoundary) {
  const order = paging ? "" : "(r.correction_id IS NULL) DESC, "
  const predicate = paging ? "AND ($3::int IS NULL OR (c.revision <= $3 AND (c.revision < $3 OR c.id > $4)))" : ""
  const params = paging ? [businessId, id, paging.after?.sort, paging.after?.id] : [businessId, id]
  const { rows } = await tx.query<Period["corrections"][number]>(
    `SELECT c.id, c.revision, c.entry_id AS "entryId", c.proposer_id AS "proposerId",
      to_char(c.start_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "startsAt",
      to_char(c.end_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "endsAt",
      c.reason, CASE WHEN r.correction_id IS NOT NULL THEN
        jsonb_build_object('decision',r.decision,'reason',r.reason,'decidedAt',
          to_char(r.decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) END AS review
      FROM timesheet_corrections c LEFT JOIN timesheet_correction_reviews r
      ON (r.business_id,r.timesheet_id,r.correction_id) = (c.business_id,c.timesheet_id,c.id)
      WHERE c.business_id = $1 AND c.timesheet_id = $2
      ${predicate}
      ORDER BY ${order}c.revision DESC, c.id LIMIT ${paging ? 21 : 20}`,
    params,
  )
  return rows
}

export async function findCorrection(
  tx: Transaction,
  actor: Actor,
  input: { periodId: string; correctionId: string },
) {
  const { rows } = await tx.query<{
    id: string
    entryId: string
    revision: number
    proposerId: string
    startsAt: Date
    endsAt: Date
    reviewed: boolean
  }>(
    `SELECT c.id,c.entry_id AS "entryId",c.revision,c.proposer_id AS "proposerId",
       c.start_at AS "startsAt",c.end_at AS "endsAt",r.correction_id IS NOT NULL AS reviewed
     FROM timesheet_corrections c LEFT JOIN timesheet_correction_reviews r
       ON (r.business_id,r.timesheet_id,r.correction_id) = (c.business_id,c.timesheet_id,c.id)
     WHERE c.business_id = $1 AND c.timesheet_id = $2 AND c.id = $3`,
    [actor.businessId, input.periodId, input.correctionId],
  )
  if (!rows[0]) throw missing()
  return rows[0]
}

export async function requirePeriod(tx: Transaction, actor: Actor, id: string) {
  const { rowCount } = await tx.query("SELECT 1 FROM timesheets WHERE business_id=$1 AND id=$2", [
    actor.businessId,
    id,
  ])
  if (!rowCount) throw missing()
}

export async function readPeriod(tx: Transaction, actor: Actor, id: string, revision?: number): Promise<Period> {
  const { rows } = await tx.query<PeriodRow>(
    `SELECT ${summary("v.revision", "r.decision")}, ${dates} ${from} AND p.id = $2
    AND ($3::int IS NULL OR v.revision = $3)
    AND (CASE WHEN $4 = 'admin' THEN r.decision = 'approved'
      ELSE $3 IS NOT NULL OR v.revision = p.current_revision END)
    ORDER BY v.revision DESC LIMIT 1`,
    [actor.businessId, id, revision ?? null, actor.role],
  )
  const row = rows[0]
  if (!row) throw missing()
  const corrections = actor.role === "admin" ? [] : await correctionList(tx, actor.businessId, row.id)
  return {
    ...row,
    from: row.from.toISOString(),
    to: row.to.toISOString(),
    submittedAt: row.submittedAt.toISOString(),
    totalMs: durationMs(row.intervals),
    corrections,
  }
}

/** `state` narrows the list to weeks whose visible revision is in that state; it never changes a week. */
export async function listPeriods(
  tx: Transaction,
  actor: Actor,
  paging?: PageBoundary & { state?: Period["state"] },
) {
  const { rows } = await tx.query<z.infer<typeof timesheetSummary>>(
    `SELECT ${summary("visible.revision", "visible.decision")}
       FROM timesheets p
       JOIN locations l ON (l.business_id,l.id) = (p.business_id,p.location_id)
       JOIN memberships m ON (m.business_id,m.id) = (p.business_id,p.employee_id)
       JOIN LATERAL (
         SELECT v.revision, r.decision
         FROM timesheet_versions v LEFT JOIN timesheet_reviews r
           ON (r.business_id,r.timesheet_id,r.revision) = (v.business_id,v.timesheet_id,v.revision)
         WHERE (v.business_id,v.timesheet_id) = (p.business_id,p.id)
           AND (CASE WHEN $2 = 'admin' THEN r.decision = 'approved' ELSE v.revision = p.current_revision END)
         ORDER BY v.revision DESC LIMIT 1
       ) visible ON true
       WHERE p.business_id = $1
         AND ($3::date IS NULL OR (p.week_start <= $3 AND (p.week_start < $3 OR p.id > $4)))
         AND ($6::text IS NULL OR coalesce(visible.decision, 'submitted') = $6)
       ORDER BY p.week_start DESC, p.id LIMIT $5`,
    [actor.businessId, actor.role, paging?.after?.sort, paging?.after?.id, paging ? 31 : 30, paging?.state],
  )
  return rows
}

export type PeriodScope = { employeeId: string; locationId: string; from: string; to: string }
export async function blockers(tx: Transaction, actor: Actor, period: PeriodScope) {
  const { rows } = await tx.query<{ open: boolean; observations: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM time_entries t
       WHERE t.business_id=$1 AND t.employee_id=$2 AND t.location_id=$3 AND t.ended_at IS NULL AND t.started_at < $5
     ) AS open, EXISTS (
       SELECT 1 FROM time_observations o
       LEFT JOIN time_observation_resolutions r ON (r.business_id,r.observation_id)=(o.business_id,o.id)
       LEFT JOIN time_observations i ON (i.business_id,i.employee_id,i.location_id,i.operation_id)=
         (o.business_id,o.employee_id,o.location_id,o.depends_on) AND i.kind='clock_in'
       LEFT JOIN time_entries t ON (t.business_id,t.employee_id,t.location_id,t.id)=
         (o.business_id,o.employee_id,o.location_id,o.entry_id)
       WHERE o.business_id=$1 AND o.employee_id=$2 AND o.location_id=$3 AND r.observation_id IS NULL
         AND ((o.captured_at >= $4 AND o.captured_at < $5) OR (o.received_at >= $4 AND o.received_at < $5)
           OR (i.captured_at >= $4 AND i.captured_at < $5) OR (t.started_at >= $4 AND t.started_at < $5))
     ) AS observations`,
    [actor.businessId, period.employeeId, period.locationId, period.from, period.to],
  )
  return rows[0]
}

export async function periodLines(tx: Transaction, actor: Actor, period: PeriodScope): Promise<PeriodLine[]> {
  const { rows } = await tx.query<{ entryId: string; startsAt: Date; endsAt: Date }>(
    `SELECT id AS "entryId",started_at AS "startsAt",ended_at AS "endsAt" FROM time_entries
       WHERE business_id=$1 AND employee_id=$2 AND location_id=$3 AND ended_at IS NOT NULL
       AND started_at >= $4 AND started_at < $5 ORDER BY started_at,id LIMIT 101`,
    [actor.businessId, period.employeeId, period.locationId, period.from, period.to],
  )
  return rows.map(({ entryId, startsAt, endsAt }) => ({
    entryId,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    originalStart: startsAt.toISOString(),
    originalEnd: endsAt.toISOString(),
  }))
}

export async function appendPeriod(
  tx: Transaction,
  actor: Actor,
  revision: { id: string; number: number; intervals: PeriodLine[] },
) {
  await tx.query(
    `INSERT INTO timesheet_versions (business_id,timesheet_id,revision,intervals,previous_revision)
      VALUES ($1,$2,$3,$4,$5)`,
    [
      actor.businessId,
      revision.id,
      revision.number,
      JSON.stringify(revision.intervals),
      revision.number === 1 ? null : revision.number - 1,
    ],
  )
  await tx.query("UPDATE timesheets SET current_revision=$3 WHERE business_id=$1 AND id=$2", [
    actor.businessId,
    revision.id,
    revision.number,
  ])
}

export async function lockPeriod(tx: Transaction, actor: Actor, id: string) {
  const current = await readPeriod(tx, actor, id)
  await lockTimeSubject(tx, actor, current.employee.id)
  return readPeriod(tx, actor, id)
}
