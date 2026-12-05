import { z } from "zod"
import { id } from "../src/domain/contracts.ts"
import { periodState, weekDate } from "../src/domain/timesheets.ts"
import { digest } from "./credentials.ts"
import type { Transaction } from "./db.ts"
import { HttpFailure } from "./failure.ts"
import type { Actor } from "./identity.ts"
import { correctionList, listPeriods } from "./timesheet-store.ts"

const cursorFormat = z.tuple([z.string(), z.string().max(10), id])
const correctionRevision = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .refine((value) => Number(value) <= 2147483647)

async function cursorScope(tx: Transaction, actor: Actor, route: string) {
  const { rows } = await tx.query<{ location_id: string }>(
    "SELECT location_id FROM location_grants WHERE business_id=$1 AND member_id=$2 ORDER BY location_id",
    [actor.businessId, actor.memberId],
  )
  return digest(
    JSON.stringify([actor.businessId, actor.memberId, actor.role, route, rows.map((row) => row.location_id)]),
  )
}

const invalidInput = (fields?: string[]) =>
  new HttpFailure(400, "INVALID_INPUT", "Check the supplied fields.", fields)

// Unknown or repeated parameters are refused so a typo cannot silently widen a list.
function checkParameters(query: URLSearchParams, allowed: string[]) {
  const names = [...query.keys()]
  if (names.length !== new Set(names).size || names.some((name) => !allowed.includes(name))) {
    throw invalidInput()
  }
}

function readState(query: URLSearchParams) {
  const value = query.get("state")
  if (value === null) return
  const state = periodState.safeParse(value)
  if (!state.success) throw invalidInput(["state"])
  return state.data
}

function readCursor(query: URLSearchParams, scope: string, sort: z.ZodType<string>) {
  const value = query.get("cursor")
  if (value === null) return
  if (/^[A-Za-z0-9_-]{1,300}$/.test(value)) {
    try {
      const fields = cursorFormat.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")))
      if (fields[0] === scope) return { sort: sort.parse(fields[1]), id: fields[2] }
    } catch {
      // Untrusted cursor payloads use the same recovery action as a changed scope.
    }
  }
  throw new HttpFailure(400, "INVALID_CURSOR", "Refresh to start a new list.")
}

function encodeCursor(scope: string, sort: string, id: string) {
  return Buffer.from(JSON.stringify([scope, sort, id])).toString("base64url")
}

export async function periodPage(tx: Transaction, actor: Actor, query: URLSearchParams) {
  checkParameters(query, ["cursor", "state"])
  const state = readState(query)
  // The unfiltered scope keeps its original name so continuations issued before this filter existed stay valid.
  const scope = await cursorScope(tx, actor, state ? `periods:${state}` : "periods")
  const rows = await listPeriods(tx, actor, { state, after: readCursor(query, scope, weekDate) })
  const periods = rows.slice(0, 30)
  const last = periods.at(-1)
  return { periods, nextCursor: rows.length > 30 && last ? encodeCursor(scope, last.weekStart, last.id) : null }
}

export async function correctionPage(tx: Transaction, actor: Actor, periodId: string, query: URLSearchParams) {
  checkParameters(query, ["cursor"])
  const scope = await cursorScope(tx, actor, periodId)
  const rows = await correctionList(tx, actor.businessId, periodId, {
    after: readCursor(query, scope, correctionRevision),
  })
  const corrections = rows.slice(0, 20)
  const last = corrections.at(-1)
  return {
    corrections,
    nextCursor: rows.length > 20 && last ? encodeCursor(scope, String(last.revision), last.id) : null,
  }
}
