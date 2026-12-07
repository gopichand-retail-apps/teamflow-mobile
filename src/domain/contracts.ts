import { z } from "zod"

export const id = z.uuid()
export const role = z.enum(["admin", "supervisor", "staff"])
export const memberRole = z.enum(["supervisor", "staff"])
export const instant = z.iso.datetime()
export const displayName = z.string().trim().min(1).max(80)
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{2,39}$/)
const password = z.string().min(12).max(128)
export const handle = slug
export const enrollmentCode = z
  .string()
  .trim()
  .min(32)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/)
export const zone = z
  .string()
  .trim()
  .max(80)
  .refine((value) => {
    if (value !== "UTC" && !value.includes("/")) return false
    try {
      new Intl.DateTimeFormat("en", { timeZone: value })
      return true
    } catch {
      return false
    }
  })
export const locationInput = z.strictObject({ name: displayName, zone })
export const signInInput = z.strictObject({ business: slug, handle, password })
export const enrollInput = z.strictObject({ code: enrollmentCode, handle, password, name: displayName })
export const bootstrapInput = enrollInput.extend({
  business: slug,
  businessName: displayName,
  location: locationInput,
})
// Connected sign-in. The issuer proves who is signing in. TeamFlow decides what that person may do.
export const issuerSubject = z.string().regex(/^[!-~]{1,128}$/)
export const federatedBootstrapInput = bootstrapInput.omit({ password: true })
export const linkInput = z.strictObject({ code: enrollmentCode })
export const identityEnrollInput = z.strictObject({
  subject: issuerSubject,
  handle,
  name: displayName,
  role: memberRole,
  locationId: z.uuid(),
})
export const emptyInput = z.strictObject({})
export const grantInput = z.strictObject({ locationId: id })
export const inviteInput = z.strictObject({ code: enrollmentCode, role: memberRole, locationId: id })
export const sessionResult = z.strictObject({ token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/) })
export const location = locationInput.extend({ id })
export const rosterMember = z.strictObject({
  id,
  handle,
  name: displayName,
  role: memberRole,
  locationId: id,
  revoked: z.boolean(),
})
export const meResult = z.strictObject({
  business: z.strictObject({ id, slug, name: displayName }),
  member: z.strictObject({ id, name: displayName, role }),
  locations: z.array(location),
})
export const rosterResult = z.array(rosterMember)
export const revisionInput = z.strictObject({ expectedRevision: z.number().int().min(1).max(2147483646) })
const localTime = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/)
const offset = z.string().regex(/^[+-]\d\d:\d\d$/)
export const spanInput = z.strictObject({
  startLocal: localTime,
  endLocal: localTime,
  startOffset: offset.optional(),
  endOffset: offset.optional(),
})
export const shiftInput = spanInput.extend({ locationId: id, employeeId: id })
export const draftInput = spanInput.extend(revisionInput.shape)
export const shiftStatus = z.enum(["draft", "published", "cancelled"])
export const revision = z.strictObject({
  revision: z.number().int().positive(),
  status: shiftStatus,
  startsAt: instant,
  endsAt: instant,
})
export const shift = revision.extend({
  id,
  location,
  employee: z.strictObject({ id, name: displayName }),
  previous: revision.nullable(),
})
export const shiftPage = z.strictObject({ shifts: z.array(shift), nextCursor: z.string().max(100).nullable() })
export const scheduleQuery = z.strictObject({
  from: instant,
  to: instant,
  cursor: z.string().max(100).optional(),
})
export const idResult = z.strictObject({ id })
export const expiryResult = z.strictObject({ expiresAt: instant })
export const success = z.strictObject({ ok: z.literal(true) })
export const failure = z.strictObject({
  code: z.string(),
  message: z.string(),
  correlationId: id,
  fieldErrors: z.array(z.string()).optional(),
})
export type Role = z.infer<typeof role>
export type User = z.infer<typeof meResult>
export type RosterMember = z.infer<typeof rosterMember>
export type Location = z.infer<typeof location>
export type Span = z.infer<typeof spanInput>
export type Shift = z.infer<typeof shift>
