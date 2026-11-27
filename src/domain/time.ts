import { Temporal } from "@js-temporal/polyfill"
import type { Span } from "./contracts.ts"

type ShiftTimeCode = "INVALID_LOCAL_TIME" | "AMBIGUOUS_LOCAL_TIME" | "INVALID_INTERVAL"

export class ShiftTimeError extends Error {
  readonly code: ShiftTimeCode
  readonly field: keyof Span
  readonly choices?: string[]

  constructor(code: ShiftTimeCode, field: keyof Span, choices?: string[]) {
    super(code)
    this.code = code
    this.field = field
    this.choices = choices
  }
}

function resolveClock(value: string, offset: string | undefined, zone: string, field: "startLocal" | "endLocal") {
  try {
    const local = Temporal.PlainDateTime.from(value, { overflow: "reject" })
    const earlier = local.toZonedDateTime(zone, { disambiguation: "earlier" })
    const later = local.toZonedDateTime(zone, { disambiguation: "later" })
    const candidates = [earlier, later].filter((item) => item.toPlainDateTime().equals(local))
    if (candidates.length === 0) throw new ShiftTimeError("INVALID_LOCAL_TIME", field)
    const choices = [...new Set(candidates.map((item) => item.offset))]
    if (choices.length > 1 && !offset) throw new ShiftTimeError("AMBIGUOUS_LOCAL_TIME", field, choices)
    const choice = candidates.find((item) => !offset || item.offset === offset)
    if (!choice) throw new ShiftTimeError("INVALID_LOCAL_TIME", field)
    return choice.epochMilliseconds
  } catch (error) {
    if (error instanceof ShiftTimeError) throw error
    throw new ShiftTimeError("INVALID_LOCAL_TIME", field)
  }
}

export function resolveLocationInstant(local: string, offset: string | undefined, zone: string) {
  return new Date(resolveClock(local, offset, zone, "startLocal")).toISOString()
}

export function resolveShiftTime(span: Span, zone: string) {
  const start = resolveClock(span.startLocal, span.startOffset, zone, "startLocal")
  const end = resolveClock(span.endLocal, span.endOffset, zone, "endLocal")
  if (end <= start || end - start > 36 * 60 * 60 * 1000) {
    throw new ShiftTimeError("INVALID_INTERVAL", "endLocal")
  }
  return {
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(end).toISOString(),
    elapsedMinutes: (end - start) / 60000,
  }
}

export function scheduleWindow(zone: string, weeks = 0, dayCount = 7, now = new Date()) {
  const local = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(zone).toPlainDate()
  const first = dayCount === 7 ? local.subtract({ days: local.dayOfWeek - 1 }).add({ weeks }) : local
  const last = first.add({ days: dayCount })
  return {
    from: new Date(first.toZonedDateTime(zone).epochMilliseconds).toISOString(),
    to: new Date(last.toZonedDateTime(zone).epochMilliseconds).toISOString(),
  }
}

export function zonedEditValue(instant: string, zone: string) {
  const zoned = Temporal.Instant.from(instant).toZonedDateTimeISO(zone)
  return { local: zoned.toPlainDateTime().toString({ smallestUnit: "minute" }), offset: zoned.offset }
}
