import { z } from "zod"
import { displayName, id, instant, location, revisionInput } from "./contracts.ts"

export const note = z.string().trim().min(3).max(240)
export const punchKind = z.enum(["clock_in", "clock_out"])
const core = { locationId: id, capturedAt: instant }
export const clockInInput = z.strictObject({ ...core, reason: note.optional() })
export const clockOutInput = z.strictObject({ ...core, ...revisionInput.shape })
const observationOutBase = { ...core, kind: z.literal("clock_out"), reason: note.optional() }

export const observationInput = z.union([
  clockInInput.extend({ kind: z.literal("clock_in") }),
  z.strictObject({ ...observationOutBase, entryId: id, ...revisionInput.shape }),
  z.strictObject({ ...observationOutBase, dependsOn: id }),
])

export const entry = z.strictObject({
  id,
  location,
  shiftId: id.nullable(),
  shiftRevision: z.number().int().positive().nullable(),
  version: z.number().int().positive(),
  startedAt: instant,
  startCapturedAt: instant,
  endedAt: instant.nullable(),
  endCapturedAt: instant.nullable(),
  exceptionReason: note.nullable(),
})
export const discrepancy = z.enum(["offline", "skew", "unpaired", "reversed", "stale", "overlap"])
const decision = z.strictObject({ reason: note, decidedAt: instant })
export const observation = z.strictObject({
  id,
  operationId: id,
  kind: punchKind,
  location,
  capturedAt: instant,
  receivedAt: instant,
  discrepancy,
  entryId: id.nullable(),
  dependsOn: id.nullable(),
  note: note.nullable(),
  decision: decision.nullable(),
})
export const clockReceipt = z.discriminatedUnion("outcome", [
  z.strictObject({
    outcome: z.literal("confirmed"),
    source: z.literal("server"),
    kind: punchKind,
    entry,
    effectiveAt: instant,
    capturedAt: instant,
    receivedAt: instant,
  }),
  z.strictObject({ outcome: z.literal("awaiting_review"), source: z.literal("device"), observation }),
])
export const clockSnapshot = z.strictObject({
  open: entry.nullable(),
  entries: z.array(entry).max(20),
  observations: z.array(observation).max(20),
})
export const reviewItem = observation.extend({
  employee: z.strictObject({ id, name: displayName }),
})
export const reviewQueue = z.array(reviewItem).max(30)
export const decisionInput = z.strictObject({ reason: note })

export type Punch = z.infer<typeof observationInput>
export type ClockReceipt = z.infer<typeof clockReceipt>
export type ClockEntry = z.infer<typeof entry>
export type Observation = z.infer<typeof observation>
export type Discrepancy = z.infer<typeof discrepancy>
export type ReviewItem = z.infer<typeof reviewItem>
