import { randomUUID } from "node:crypto"
import type { z } from "zod"
import {
  id,
  instant,
  type scheduleQuery,
  type Shift,
  type shiftInput,
  type Span,
} from "../src/domain/contracts.ts"
import { resolveShiftTime, ShiftTimeError } from "../src/domain/time.ts"
import { audit } from "./commands.ts"
import type { Transaction } from "./db.ts"
import { scopedLocation } from "./directory.ts"
import { conflict, forbidden, HttpFailure, missing, pgCode } from "./failure.ts"
import { type Actor, requireRole } from "./identity.ts"

type Status = Shift["status"]
type ShiftRow = Omit<Shift, "startsAt" | "endsAt"> & { startsAt: Date; endsAt: Date }
type RevisionTarget = {
  id: string
  zone: string
  employeeId: string
  revision: number
  status: Status
  startsAt: Date
  endsAt: Date
  visibleRevision: number | null
}

const pageSize = 30
const day = 86_400_000

function times(span: Span, zone: string) {
  try {
    return resolveShiftTime(span, zone)
  } catch (error) {
    if (!(error instanceof ShiftTimeError)) throw error
    throw new HttpFailure(
      400,
      error.code,
      error.choices ? error.choices.join(", ") : "Check the shift dates and times.",
      [error.field],
    )
  }
}

const projection = `s.id, r.revision, r.status, r.starts_at AS "startsAt", r.ends_at AS "endsAt",
  jsonb_build_object('id', l.id, 'name', l.name, 'zone', s.zone) AS location,
  jsonb_build_object('id', m.id, 'name', m.name) AS employee,
  CASE WHEN p.revision IS NOT NULL THEN jsonb_build_object(
    'revision', p.revision, 'status', p.status,
    'startsAt', to_char(p.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'endsAt', to_char(p.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ) END AS previous`

const scopedShiftJoin = (revision: string) => `FROM shifts s
  JOIN locations l ON (l.business_id, l.id) = (s.business_id, s.location_id)
  JOIN memberships m ON (m.business_id, m.id) = (s.business_id, s.employee_id)
  JOIN shift_revisions r ON (r.business_id, r.shift_id, r.revision) =
    (s.business_id, s.id, ${revision})
  LEFT JOIN shift_revisions p ON (p.business_id, p.shift_id, p.revision) = (s.business_id, s.id, r.previous_visible)
  WHERE s.business_id = $1 AND ($3 <> 'staff' OR s.employee_id = $2)
    AND EXISTS (SELECT 1 FROM location_grants g WHERE
      (g.business_id, g.location_id, g.member_id) = (s.business_id, s.location_id, $2))`
const agendaJoin = scopedShiftJoin("CASE WHEN $3 = 'staff' THEN s.visible_revision ELSE s.current_revision END")
const publishedJoin = scopedShiftJoin("s.visible_revision")

function view(row: ShiftRow): Shift {
  return { ...row, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() }
}

export async function listShifts(tx: Transaction, actor: Actor, query: z.infer<typeof scheduleQuery>) {
  if (actor.role === "admin") throw forbidden()
  const width = Date.parse(query.to) - Date.parse(query.from)
  if (width <= 0 || width > 63 * day)
    throw new HttpFailure(400, "INVALID_RANGE", "Choose a window of up to 63 days.")
  const cursor = query.cursor?.split("~")
  if (
    cursor &&
    (cursor.length !== 2 || !instant.safeParse(cursor[0]).success || !id.safeParse(cursor[1]).success)
  ) {
    throw new HttpFailure(400, "INVALID_CURSOR", "Refresh the schedule to start a new page.")
  }
  const { rows } = await tx.query<ShiftRow>(
    `SELECT ${projection} ${agendaJoin}
      AND r.starts_at < $5 AND r.ends_at > $4
      AND ($6::timestamptz IS NULL OR (r.starts_at, s.id) > ($6, $7::uuid))
      ORDER BY r.starts_at, s.id LIMIT $8`,
    [actor.businessId, actor.memberId, actor.role, query.from, query.to, cursor?.[0], cursor?.[1], pageSize + 1],
  )
  const shifts = rows.slice(0, pageSize).map(view)
  const last = shifts.at(-1)
  return { shifts, nextCursor: rows.length > pageSize && last ? `${last.startsAt}~${last.id}` : null }
}

export async function nextShift(tx: Transaction, actor: Actor, now = new Date()) {
  if (actor.role === "admin") throw forbidden()
  // Compare actual instants and keep Today's 14 local calendar days for each candidate store.
  const { rows } = await tx.query<ShiftRow>(
    `SELECT ${projection} ${publishedJoin}
       AND r.status = 'published' AND s.published_end > $4::timestamptz
       AND s.published_start < (($4::timestamptz AT TIME ZONE s.zone)::date + 14)::timestamp AT TIME ZONE s.zone
       ORDER BY s.published_start, s.id LIMIT 1`,
    [actor.businessId, actor.memberId, actor.role, now],
  )
  return rows[0] ? view(rows[0]) : null
}

export async function readShift(tx: Transaction, actor: Actor, id: string) {
  if (actor.role === "admin") throw forbidden()
  const { rows } = await tx.query<ShiftRow>(`SELECT ${projection} ${agendaJoin} AND s.id = $4`, [
    actor.businessId,
    actor.memberId,
    actor.role,
    id,
  ])
  if (!rows[0]) throw missing()
  return view(rows[0])
}

async function activeStaff(
  tx: Transaction,
  businessId: string,
  person: { employeeId: string; locationId: string },
) {
  const employee = await tx.query(
    `SELECT 1 FROM memberships m JOIN location_grants g ON (g.business_id, g.member_id) = (m.business_id, m.id)
     WHERE m.business_id = $1 AND m.id = $2 AND g.location_id = $3 AND m.revoked_at IS NULL AND m.role = 'staff'
     FOR SHARE OF m`,
    [businessId, person.employeeId, person.locationId],
  )
  if (!employee.rowCount) throw missing()
}

export async function createDraft(
  tx: Transaction,
  actor: Actor,
  input: z.infer<typeof shiftInput>,
  correlationId: string,
) {
  requireRole(actor, "supervisor")
  const location = await scopedLocation(tx, actor, input.locationId)
  const span = times(input, location.zone)
  const shiftId = randomUUID()
  await tx.query(
    `INSERT INTO shifts (business_id, id, employee_id, location_id, zone, current_revision)
       VALUES ($1, $2, $3, $4, $5, 1)`,
    [actor.businessId, shiftId, input.employeeId, input.locationId, location.zone],
  )
  await tx.query(
    `INSERT INTO shift_revisions (business_id, shift_id, revision, status, starts_at, ends_at)
      VALUES ($1, $2, 1, 'draft', $3, $4)`,
    [actor.businessId, shiftId, span.startsAt, span.endsAt],
  )
  await audit(tx, actor, { action: "shift.draft", target: shiftId, revision: 1, correlationId })
  return readShift(tx, actor, shiftId)
}

export async function authorizeDraft(tx: Transaction, actor: Actor, input: z.infer<typeof shiftInput>) {
  requireRole(actor, "supervisor")
  await scopedLocation(tx, actor, input.locationId)
  await activeStaff(tx, actor.businessId, input)
}

async function lockShift(tx: Transaction, actor: Actor, id: string) {
  const locked = await tx.query(
    `SELECT s.id FROM shifts s
      WHERE s.business_id = $1 AND s.id = $2 AND EXISTS (
        SELECT 1 FROM location_grants g WHERE
          (g.business_id, g.location_id, g.member_id) = (s.business_id, s.location_id, $3)
      ) FOR UPDATE OF s`,
    [actor.businessId, id, actor.memberId],
  )
  if (!locked.rowCount) throw missing()
  const { rows } = await tx.query<RevisionTarget & { locationId: string }>(
    `SELECT s.id, s.zone, s.location_id AS "locationId", s.employee_id AS "employeeId",
      s.visible_revision AS "visibleRevision", r.revision, r.status, r.starts_at AS "startsAt", r.ends_at AS "endsAt"
      FROM shifts s JOIN shift_revisions r ON (r.business_id, r.shift_id, r.revision) =
        (s.business_id, s.id, s.current_revision)
      WHERE s.business_id = $1 AND s.id = $2`,
    [actor.businessId, id],
  )
  if (!rows[0]) throw missing()
  return rows[0]
}

type Change = { shiftId: string; expectedRevision: number; correlationId: string } & (
  | { status: "draft"; span: Span }
  | { status: "published" | "cancelled" }
)

export async function changeShift(tx: Transaction, actor: Actor, change: Change) {
  requireRole(actor, "supervisor")
  const target = await lockShift(tx, actor, change.shiftId)
  if (target.revision !== change.expectedRevision) {
    throw conflict("STALE_REVISION", "The shift changed. Refresh and compare the latest revision.")
  }
  if (target.status === "cancelled" || (change.status === "published" && target.status !== "draft")) {
    throw conflict("INVALID_TRANSITION", "The shift cannot move to that state.")
  }
  if (change.status !== "cancelled") await activeStaff(tx, actor.businessId, target)
  if (change.status !== "draft") {
    // Serializing by employee prevents competing GiST writes from deadlocking across locations.
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [
      `${actor.businessId}:${target.employeeId}`,
    ])
  }
  const span = change.status === "draft" ? times(change.span, target.zone) : target
  const visible =
    change.status === "cancelled" && target.visibleRevision ? await readPublishedTimes(tx, actor, target) : span
  const revision = target.revision + 1

  try {
    await appendRevision(tx, actor, { target, revision, status: change.status, span: visible })
  } catch (error) {
    if (pgCode(error) === "23P01") {
      throw conflict("SHIFT_OVERLAP", "This employee already has a published shift in that time range.")
    }
    throw error
  }

  await audit(tx, actor, {
    action: `shift.${change.status}`,
    target: target.id,
    revision,
    correlationId: change.correlationId,
  })
  return readShift(tx, actor, target.id)
}

async function readPublishedTimes(tx: Transaction, actor: Actor, target: RevisionTarget) {
  const { rows } = await tx.query<{ startsAt: Date; endsAt: Date }>(
    `SELECT starts_at AS "startsAt", ends_at AS "endsAt" FROM shift_revisions
      WHERE business_id = $1 AND shift_id = $2 AND revision = $3`,
    [actor.businessId, target.id, target.visibleRevision],
  )
  if (!rows[0]) throw missing()
  return rows[0]
}

async function appendRevision(
  tx: Transaction,
  actor: Actor,
  update: {
    target: RevisionTarget
    revision: number
    status: Status
    span: { startsAt: string | Date; endsAt: string | Date }
  },
) {
  const { target, revision, status, span } = update
  await tx.query(
    `INSERT INTO shift_revisions (business_id, shift_id, revision, status, starts_at, ends_at, previous_visible)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [actor.businessId, target.id, revision, status, span.startsAt, span.endsAt, target.visibleRevision],
  )
  if (status === "draft" || (status === "cancelled" && target.visibleRevision === null)) {
    await tx.query("UPDATE shifts SET current_revision = $3 WHERE business_id = $1 AND id = $2", [
      actor.businessId,
      target.id,
      revision,
    ])
  } else {
    await tx.query(
      `UPDATE shifts SET current_revision = $3, visible_revision = $3, published_start = $4, published_end = $5
        WHERE business_id = $1 AND id = $2`,
      [
        actor.businessId,
        target.id,
        revision,
        status === "published" ? span.startsAt : null,
        status === "published" ? span.endsAt : null,
      ],
    )
  }
}
