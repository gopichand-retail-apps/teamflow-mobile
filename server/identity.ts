import { randomUUID } from "node:crypto"
import type { z } from "zod"
import type { bootstrapInput, enrollInput, locationInput, Role, signInInput } from "../src/domain/contracts.ts"
import { audit } from "./commands.ts"
import { digest, hashPassword, randomCode, verifyPassword } from "./credentials.ts"
import type { Transaction } from "./db.ts"
import { conflict, forbidden, HttpFailure, unauthorized } from "./failure.ts"

export type Actor = { businessId: string; memberId: string; role: Role }

export function requireRole(actor: Actor, role: Role) {
  if (actor.role !== role) throw forbidden()
}

export async function identify(tx: Transaction, token: string) {
  const { rows } = await tx.query<Actor>(
    `SELECT m.business_id AS "businessId", m.id AS "memberId", m.role
     FROM sessions s JOIN memberships m ON (s.business_id, s.member_id) = (m.business_id, m.id)
     WHERE s.digest = $1 AND s.expires_at > now() AND m.revoked_at IS NULL
     FOR SHARE OF s, m`,
    [digest(token)],
  )
  const actor = rows[0]
  if (!actor) throw unauthorized()
  await tx.query(
    `SELECT set_config('teamflow.business', $1, true), set_config('teamflow.member', $2, true),
      set_config('teamflow.role', $3, true)`,
    [actor.businessId, actor.memberId, actor.role],
  )
  return actor
}

export async function session(tx: Transaction, actor: Pick<Actor, "businessId" | "memberId">) {
  const token = randomCode()
  await tx.query("DELETE FROM sessions WHERE business_id = $1 AND member_id = $2 AND expires_at <= now()", [
    actor.businessId,
    actor.memberId,
  ])
  await tx.query(
    `INSERT INTO sessions (digest, business_id, member_id, expires_at)
     VALUES ($1, $2, $3, now() + interval '8 hours')`,
    [digest(token), actor.businessId, actor.memberId],
  )
  return { token }
}

export async function signIn(tx: Transaction, input: z.infer<typeof signInInput>, correlationId: string) {
  const { rows } = await tx.query<Actor & { password: string }>(
    `SELECT m.business_id AS "businessId", m.id AS "memberId", m.role, m.password_hash AS password
     FROM memberships m JOIN businesses b ON b.id = m.business_id
     WHERE b.slug = $1 AND m.handle = $2 AND m.revoked_at IS NULL FOR SHARE OF m`,
    [input.business, input.handle],
  )
  const actor = rows[0]
  if (!(await verifyPassword(input.password, actor?.password)) || !actor) {
    throw new HttpFailure(401, "INVALID_CREDENTIALS", "Check your business, handle and password.")
  }
  await audit(tx, actor, { action: "session.sign_in", target: actor.memberId, correlationId })
  return session(tx, actor)
}

async function addMember(
  tx: Transaction,
  actor: Actor,
  input: Pick<z.infer<typeof enrollInput>, "handle" | "name" | "password">,
) {
  await tx.query(
    `INSERT INTO memberships (business_id, id, handle, name, role, password_hash)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [actor.businessId, actor.memberId, input.handle, input.name, actor.role, await hashPassword(input.password)],
  )
}

export async function addLocation(tx: Transaction, businessId: string, location: z.infer<typeof locationInput>) {
  const id = randomUUID()
  await tx.query("INSERT INTO locations (business_id, id, name, zone) VALUES ($1, $2, $3, $4)", [
    businessId,
    id,
    location.name,
    location.zone,
  ])
  return { id }
}

export async function bootstrap(tx: Transaction, input: z.infer<typeof bootstrapInput>, correlationId: string) {
  await tx.query("SELECT pg_advisory_xact_lock(424658205)")
  const code = await tx.query(
    `UPDATE bootstrap_codes SET used_at = now()
      WHERE digest = $1 AND expires_at > now() AND used_at IS NULL RETURNING digest`,
    [digest(input.code)],
  )
  if (!code.rowCount) throw new HttpFailure(400, "INVALID_CODE", "This code is invalid, expired or already used.")
  const actor: Actor = { businessId: randomUUID(), memberId: randomUUID(), role: "admin" }
  await tx.query("INSERT INTO businesses (id, slug, name) VALUES ($1, $2, $3)", [
    actor.businessId,
    input.business,
    input.businessName,
  ])
  const location = await addLocation(tx, actor.businessId, input.location)
  await addMember(tx, actor, input)
  await audit(tx, actor, { action: "business.bootstrap", target: actor.businessId, correlationId })
  await audit(tx, actor, { action: "location.create", target: location.id, correlationId })
  return session(tx, actor)
}

export async function enroll(tx: Transaction, input: z.infer<typeof enrollInput>, correlationId: string) {
  const code = await tx.query<{ businessId: string; locationId: string; role: Role }>(
    `UPDATE enrollment_codes SET used_at = now()
      WHERE digest = $1 AND expires_at > now() AND used_at IS NULL
      RETURNING business_id AS "businessId", location_id AS "locationId", role`,
    [digest(input.code)],
  )
  const grant = code.rows[0]
  if (!grant) throw new HttpFailure(400, "INVALID_CODE", "This code is invalid, expired or already used.")
  const actor = { businessId: grant.businessId, role: grant.role, memberId: randomUUID() }
  await addMember(tx, actor, input)
  await tx.query("INSERT INTO location_grants (business_id, member_id, location_id) VALUES ($1, $2, $3)", [
    actor.businessId,
    actor.memberId,
    grant.locationId,
  ])
  await audit(tx, actor, { action: "membership.enroll", target: actor.memberId, correlationId })
  return session(tx, actor)
}

export async function issueBootstrap(tx: Transaction) {
  await tx.query("SELECT pg_advisory_xact_lock(424658205)")
  const existing = await tx.query("SELECT 1 FROM businesses LIMIT 1")
  if (existing.rowCount) throw conflict("BOOTSTRAP_COMPLETE", "The local business is already set up.")
  const code = randomCode()
  await tx.query("UPDATE bootstrap_codes SET used_at = now() WHERE used_at IS NULL")
  await tx.query("INSERT INTO bootstrap_codes (digest, expires_at) VALUES ($1, now() + interval '15 minutes')", [
    digest(code),
  ])
  return code
}
