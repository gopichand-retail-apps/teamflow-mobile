import { randomUUID } from "node:crypto"
import type { z } from "zod"
import type {
  identityEnrollInput,
  inviteInput,
  linkInput,
  Location,
  RosterMember,
  User,
} from "../src/domain/contracts.ts"
import { audit } from "./commands.ts"
import { digest } from "./credentials.ts"
import type { Transaction } from "./db.ts"
import { forbidden, missing } from "./failure.ts"
import { type Actor, addMember, insertLink, requireRole } from "./identity.ts"

export async function me(tx: Transaction, actor: Actor): Promise<User> {
  const business = (
    await tx.query<User["business"]>("SELECT id, slug, name FROM businesses WHERE id = $1", [actor.businessId])
  ).rows[0]
  const member = (
    await tx.query<User["member"]>("SELECT id, name, role FROM memberships WHERE business_id = $1 AND id = $2", [
      actor.businessId,
      actor.memberId,
    ])
  ).rows[0]
  if (!business || !member) throw missing()
  const { rows: locations } = await tx.query<Location>(
    `SELECT l.id, l.name, l.zone FROM locations l WHERE l.business_id = $1
     AND ($3 = 'admin' OR EXISTS (
       SELECT 1 FROM location_grants g WHERE (g.business_id, g.location_id) = (l.business_id, l.id) AND g.member_id = $2
     )) ORDER BY lower(l.name), l.id LIMIT 100`,
    [actor.businessId, actor.memberId, actor.role],
  )
  return { business, member, locations }
}

export async function scopedLocation(tx: Transaction, actor: Actor, locationId: string) {
  const { rows } = await tx.query<Location>(
    `SELECT l.id, l.name, l.zone FROM locations l WHERE l.business_id = $1 AND l.id = $2
      AND ($4 = 'admin' OR EXISTS (
        SELECT 1 FROM location_grants g WHERE (g.business_id, g.location_id) = (l.business_id, l.id) AND g.member_id = $3
      ))`,
    [actor.businessId, locationId, actor.memberId, actor.role],
  )
  const location = rows[0]
  if (!location) throw missing()
  return location
}

export async function roster(tx: Transaction, actor: Actor) {
  if (actor.role === "staff") throw forbidden()
  const { rows } = await tx.query<RosterMember>(
    `SELECT m.id, m.handle, m.name, m.role, g.location_id AS "locationId", (m.revoked_at IS NOT NULL) AS revoked
       FROM memberships m JOIN location_grants g ON (g.business_id, g.member_id) = (m.business_id, m.id)
      WHERE m.business_id = $1 AND m.role IN ('supervisor', 'staff')
      AND ($3 = 'admin' OR (m.role = 'staff' AND m.revoked_at IS NULL AND EXISTS (
        SELECT 1 FROM location_grants x WHERE x.business_id = m.business_id
          AND x.member_id = $2 AND x.location_id = g.location_id
      ))) ORDER BY lower(m.name), m.id, g.location_id LIMIT 200`,
    [actor.businessId, actor.memberId, actor.role],
  )
  return rows
}

export async function invite(
  tx: Transaction,
  actor: Actor,
  input: z.infer<typeof inviteInput>,
  correlationId: string,
) {
  requireRole(actor, "admin")
  await scopedLocation(tx, actor, input.locationId)
  const { rows } = await tx.query<{ expiresAt: Date }>(
    `INSERT INTO enrollment_codes (digest, business_id, location_id, role, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '15 minutes') RETURNING expires_at AS "expiresAt"`,
    [digest(input.code), actor.businessId, input.locationId, input.role],
  )
  await audit(tx, actor, { action: `enrollment.issue.${input.role}`, target: input.locationId, correlationId })
  return { expiresAt: rows[0]?.expiresAt.toISOString() }
}

export async function grantLocation(
  tx: Transaction,
  actor: Actor,
  input: { memberId: string; locationId: string },
  correlationId: string,
) {
  requireRole(actor, "admin")
  await scopedLocation(tx, actor, input.locationId)
  const member = await tx.query(
    "SELECT 1 FROM memberships WHERE business_id = $1 AND id = $2 AND role <> 'admin' AND revoked_at IS NULL FOR SHARE",
    [actor.businessId, input.memberId],
  )
  if (!member.rowCount) throw missing()
  const grant = await tx.query(
    "INSERT INTO location_grants (business_id, member_id, location_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
    [actor.businessId, input.memberId, input.locationId],
  )
  if (grant.rowCount) {
    await audit(tx, actor, { action: "membership.location_grant", target: input.memberId, correlationId })
  }
  return { ok: true }
}

export async function revoke(tx: Transaction, actor: Actor, memberId: string, correlationId: string) {
  requireRole(actor, "admin")
  const member = await tx.query(
    `UPDATE memberships SET revoked_at = now()
      WHERE business_id = $1 AND id = $2 AND role <> 'admin' AND revoked_at IS NULL`,
    [actor.businessId, memberId],
  )
  if (!member.rowCount) throw missing()
  await tx.query("DELETE FROM sessions WHERE business_id = $1 AND member_id = $2", [actor.businessId, memberId])
  await audit(tx, actor, { action: "membership.revoke", target: memberId, correlationId })
  return { ok: true }
}

/** Operator pre-enrollment: create the membership and its link for a subject the operator provisioned at the issuer. */
export async function enrollIdentity(
  tx: Transaction,
  actor: Actor,
  input: z.infer<typeof identityEnrollInput>,
  issuer: string,
  correlationId: string,
) {
  requireRole(actor, "admin")
  await scopedLocation(tx, actor, input.locationId)
  const member: Actor = { businessId: actor.businessId, memberId: randomUUID(), role: input.role }
  await addMember(tx, member, input)
  await tx.query("INSERT INTO location_grants (business_id, member_id, location_id) VALUES ($1, $2, $3)", [
    member.businessId,
    member.memberId,
    input.locationId,
  ])
  await insertLink(tx, { issuer, subject: input.subject, provider: null }, member)
  await audit(tx, actor, { action: "membership.enroll_identity", target: member.memberId, correlationId })
  return { id: member.memberId }
}

export async function issueLinkCode(
  tx: Transaction,
  actor: Actor,
  memberId: string,
  input: z.infer<typeof linkInput>,
  correlationId: string,
) {
  requireRole(actor, "admin")
  const member = await tx.query(
    "SELECT 1 FROM memberships WHERE business_id = $1 AND id = $2 AND revoked_at IS NULL FOR SHARE",
    [actor.businessId, memberId],
  )
  if (!member.rowCount) throw missing()
  const { rows } = await tx.query<{ expiresAt: Date }>(
    `INSERT INTO link_codes (digest, business_id, member_id, expires_at)
       VALUES ($1, $2, $3, now() + interval '15 minutes') RETURNING expires_at AS "expiresAt"`,
    [digest(input.code), actor.businessId, memberId],
  )
  await audit(tx, actor, { action: "identity.link_code_issue", target: memberId, correlationId })
  return { expiresAt: rows[0]?.expiresAt.toISOString() }
}
