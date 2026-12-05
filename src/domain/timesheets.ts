import { Temporal } from "@js-temporal/polyfill"
import { z } from "zod"
import { note } from "./clock.ts"
import { displayName, id, instant, location, type Role, revisionInput } from "./contracts.ts"

export const weekDate = z.iso.date().refine((date) => new Date(`${date}T00:00:00Z`).getUTCDay() === 1)
export const submitPeriod = z.strictObject({
  locationId: id,
  weekStart: weekDate,
  expectedRevision: z.number().int().min(0).max(2147483646),
})
export const reviewPeriod = revisionInput.extend({ decision: z.enum(["approved", "returned"]), reason: note })
export const proposeCorrection = revisionInput.extend({
  entryId: id,
  startsAt: instant,
  endsAt: instant,
  reason: note,
})
export const decideCorrection = reviewPeriod
export const periodState = z.enum(["submitted", "returned", "approved"])
export type PeriodFilter = z.infer<typeof periodState> | "all"

/** Administrators read approved revisions only, so any other state would always list nothing for them. */
export const periodFilters = (role: Role): PeriodFilter[] =>
  role === "admin" ? ["all", "approved"] : ["all", "submitted", "returned", "approved"]

/** The list request for one filter. The server binds each continuation cursor to the filter that issued it. */
export function periodListPath(filter: PeriodFilter, cursor = "") {
  const query = new URLSearchParams()
  if (filter !== "all") query.set("state", filter)
  if (cursor) query.set("cursor", cursor)
  const text = query.toString()
  return text ? `/v1/timesheets/page?${text}` : "/v1/timesheets/page"
}
const review = z.strictObject({ decision: reviewPeriod.shape.decision, reason: note, decidedAt: instant })
export const timesheetLine = z.strictObject({
  entryId: id,
  originalStart: instant,
  originalEnd: instant,
  startsAt: instant,
  endsAt: instant,
})
export const timesheetSummary = z.strictObject({
  id,
  weekStart: weekDate,
  location,
  employee: z.strictObject({ id, name: displayName }),
  revision: z.number().int().positive(),
  state: periodState,
})
const correction = z.strictObject({
  id,
  revision: z.number().int().positive(),
  entryId: id,
  proposerId: id,
  startsAt: instant,
  endsAt: instant,
  reason: note,
  review: review.nullable(),
})
export const timesheet = timesheetSummary.extend({
  from: instant,
  to: instant,
  submittedAt: instant,
  previousRevision: z.number().int().positive().nullable(),
  intervals: z.array(timesheetLine).min(1).max(100),
  totalMs: z.number().int().nonnegative(),
  review: review.nullable(),
  corrections: z.array(correction).max(20),
})
export const periodList = z.array(timesheetSummary).max(30)
const nextCursor = z.string().max(300).nullable()
export const periodPage = z.strictObject({ periods: periodList, nextCursor })
export const correctionPage = z.strictObject({ corrections: timesheet.shape.corrections, nextCursor })
export const csvFile = z.strictObject({ filename: z.string().max(120), contents: z.string().max(100000) })
export type Period = z.infer<typeof timesheet>
export type PeriodLine = z.infer<typeof timesheetLine>

export function weekWindow(weekStart: string, zone: string) {
  const monday = Temporal.PlainDate.from(weekDate.parse(weekStart))
  return {
    from: monday.toZonedDateTime(zone).toInstant().toString(),
    to: monday.add({ days: 7 }).toZonedDateTime(zone).toInstant().toString(),
  }
}

export function lastClosedWeek(zone: string, now = new Date()) {
  const current = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(zone).toPlainDate()
  return current.subtract({ days: current.dayOfWeek + 6 }).toString()
}

export function durationMs(lines: PeriodLine[]) {
  return lines.reduce((total, row) => total + Date.parse(row.endsAt) - Date.parse(row.startsAt), 0)
}
