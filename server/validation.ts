import type { z } from "zod"
import { HttpFailure } from "./failure.ts"

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) {
    throw new HttpFailure(400, "INVALID_INPUT", "Check the supplied fields.", [
      ...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? "body"))),
    ])
  }
  return result.data
}
