import { randomUUID } from "node:crypto"
import { digest } from "./credentials.ts"
import type { Transaction } from "./db.ts"
import { conflict } from "./failure.ts"
import type { Actor } from "./identity.ts"

export type Command = { operationId: string; correlationId: string; route: string; input: unknown }

export async function runCommand<T>(
  tx: Transaction,
  actor: Actor,
  command: Command,
  mutate: () => Promise<T>,
): Promise<T> {
  const { businessId, memberId } = actor
  const { operationId, route, input } = command
  const fingerprint = digest(JSON.stringify([route, input]))
  // The advisory lock coordinates the same operation across connections before a receipt exists.
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `${businessId}:${memberId}:${operationId}`,
  ])
  const previous = await tx.query<{ fingerprint: string; result: T; replayable: boolean }>(
    `SELECT fingerprint, result, created_at > now() - interval '7 days' AS replayable
       FROM command_receipts WHERE business_id = $1 AND member_id = $2 AND operation_id = $3`,
    [businessId, memberId, operationId],
  )
  const receipt = previous.rows[0]
  if (receipt) {
    if (receipt.fingerprint !== fingerprint)
      throw conflict("IDEMPOTENCY_CONFLICT", "This action key is already in use.")
    if (!receipt.replayable) throw conflict("REPLAY_EXPIRED", "Refresh before starting a new change.")
    return receipt.result
  }
  const result = await mutate()
  await tx.query(
    `INSERT INTO command_receipts (business_id, member_id, operation_id, fingerprint, result)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [businessId, memberId, operationId, fingerprint, JSON.stringify(result)],
  )
  return result
}

export async function audit(
  tx: Transaction,
  actor: Pick<Actor, "businessId" | "memberId">,
  event: { action: string; target: string; correlationId: string; revision?: number },
) {
  await tx.query(
    `INSERT INTO audit_events (id, business_id, actor_id, action, target_id, revision, correlation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      randomUUID(),
      actor.businessId,
      actor.memberId,
      event.action,
      event.target,
      event.revision ?? null,
      event.correlationId,
    ],
  )
}
