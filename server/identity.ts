import { randomUUID } from "node:crypto"
import type { z } from "zod"
import type {
  bootstrapInput,
  enrollInput,
  federatedBootstrapInput,
  linkInput,
  locationInput,
  Role,
  signInInput,
} from "../src/domain/contracts.ts"
import { audit } from "./commands.ts"
import { digest, hashPassword, randomCode, verifyPassword } from "./credentials.ts"
import type { Transaction } from "./db.ts"
import { conflict, forbidden, HttpFailure, unauthorized } from "./failure.ts"
import type { VerifiedIdentity } from "./federation.ts"

export type Actor = { businessId: string; memberId: string; role: Role }

export function requireRole(actor: Actor, role: Role) {
  if (actor.role !== role) throw forbidden()
}

async function scopeTo(tx: Transaction, actor: Actor) {
  await tx.query(
    `SELECT set_config('teamflow.business', $1, true), set_config('teamflow.member', $2, true),
      set_config('teamflow.role', $3, true)`,
    [actor.businessId, actor.memberId, actor.role],
  )
  return actor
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
  return scopeTo(tx, actor)
}

/**
 * Maps a verified (issuer, subject) to its one membership on every request, so a revoked membership is denied on the
 * next read, mutation, export or replay. The role and locations come from TeamFlow rows, never from the token.
 */
export async function identifyVerified(tx: Transaction, identity: VerifiedIdentity) {
  const { rows } = await tx.query<Actor & { revoked: boolean }>(
    `SELECT m.business_id AS "businessId", m.id AS "memberId", m.role, m.revoked_at IS NOT NULL AS revoked
       FROM identity_links l JOIN memberships m ON (l.business_id, l.member_id) = (m.business_id, m.id)
      WHERE l.issuer = $1 AND l.subject = $2 FOR SHARE OF m`,
    [identity.issuer, identity.subject],
  )
  const found = rows[0]
  if (!found) {
    throw new HttpFailure(
      403,
      "NOT_PROVISIONED",
      "This account is not set up in TeamFlow. Ask a manager for a link code.",
    )
  }
  if (found.revoked) throw unauthorized()
  return scopeTo(tx, { businessId: found.businessId, memberId: found.memberId, role: found.role })
}

export async function insertLink(tx: Transaction, identity: VerifiedIdentity, actor: Actor) {
  await tx.query(
    `INSERT INTO identity_links (issuer, subject, business_id, member_id, provider) VALUES ($1, $2, $3, $4, $5)`,
    [identity.issuer, identity.subject, actor.businessId, actor.memberId, identity.provider],
  )
}

/** Verified linking: one operator-issued code attaches the signed-in subject to exactly one named membership. */
export async function linkIdentity(
  tx: Transaction,
  identity: VerifiedIdentity,
  input: z.infer<typeof linkInput>,
  correlationId: string,
) {
  const code = await tx.query<Actor>(
    `UPDATE link_codes c SET used_at = now() FROM memberships m
      WHERE c.digest = $1 AND c.expires_at > now() AND c.used_at IS NULL
        AND (m.business_id, m.id) = (c.business_id, c.member_id) AND m.revoked_at IS NULL
      RETURNING c.business_id AS "businessId", c.member_id AS "memberId", m.role`,
    [digest(input.code)],
  )
  const actor = code.rows[0]
  if (!actor) throw new HttpFailure(400, "INVALID_CODE", "This code is invalid, expired or already used.")
  await insertLink(tx, identity, actor)
  await audit(tx, actor, { action: "identity.link", target: actor.memberId, correlationId })
  return { ok: true as const }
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

// A member reached only through an issuer has no password hash, and password sign-in refuses a missing hash.
export async function addMember(
  tx: Transaction,
  actor: Actor,
  input: Pick<z.infer<typeof enrollInput>, "handle" | "name"> & { password?: string },
) {
  await tx.query(
    `INSERT INTO memberships (business_id, id, handle, name, role, password_hash)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      actor.businessId,
      actor.memberId,
      input.handle,
      input.name,
      actor.role,
      input.password === undefined ? null : await hashPassword(input.password),
    ],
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

type BootstrapInput = z.infer<typeof bootstrapInput> | z.infer<typeof federatedBootstrapInput>

/** With a verified identity the first administrator is linked to the issuer and gets no TeamFlow password. */
export async function bootstrap(
  tx: Transaction,
  input: BootstrapInput,
  correlationId: string,
  identity?: VerifiedIdentity,
) {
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
  if (identity) await insertLink(tx, identity, actor)
  await audit(tx, actor, { action: "business.bootstrap", target: actor.businessId, correlationId })
  await audit(tx, actor, { action: "location.create", target: location.id, correlationId })
  return identity ? { ok: true as const } : session(tx, actor)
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
