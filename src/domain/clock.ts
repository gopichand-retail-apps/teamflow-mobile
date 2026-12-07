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

const resolution = z.discriminatedUnion("outcome", [
  decision.extend({ outcome: z.literal("accepted"), intervalId: id, counterpartId: id }),
  decision.extend({ outcome: z.literal("excluded"), intervalId: z.null(), counterpartId: id.nullable() }),
])
export const reconciledObservation = observation.extend({ decision: resolution.nullable() })
export const reconciledClockSnapshot = clockSnapshot.extend({
  observations: z.array(reconciledObservation).max(20),
})
export const reconciliationItem = reconciledObservation.extend({
  ...reviewItem.pick({ employee: true }).shape,
  start: reconciledObservation
    .pick({ id: true, capturedAt: true, receivedAt: true, discrepancy: true, note: true })
    .nullable(),
})
export const reconciliationQueue = z.array(reconciliationItem).max(30)
export const resolutionInput = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("accepted"), reason: note }),
  z.strictObject({ outcome: z.literal("excluded"), reason: note, includeStart: z.boolean().optional() }),
])
export const reconciliationReceipt = z.strictObject({
  observations: z.array(reconciledObservation).min(1).max(2),
})
export type ReconciledObservation = z.infer<typeof reconciledObservation>
export type ReconciliationItem = z.infer<typeof reconciliationItem>
export type ResolutionInput = z.infer<typeof resolutionInput>

export type Punch = z.infer<typeof observationInput>
export type ClockReceipt = z.infer<typeof clockReceipt>
export type ClockEntry = z.infer<typeof entry>
export type Observation = z.infer<typeof observation>
export type Discrepancy = z.infer<typeof discrepancy>
export type ReviewItem = z.infer<typeof reviewItem>
