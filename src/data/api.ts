import type { z } from "zod"
import { failure } from "../domain/contracts"
import { apiOrigin } from "./environment"

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly correlationId?: string
  readonly fields?: string[]

  constructor(code: string, status: number, correlationId?: string, fields?: string[]) {
    super(code)
    this.code = code
    this.status = status
    this.correlationId = correlationId
    this.fields = fields
  }
}

type Options = {
  token?: string
  body?: unknown
  operationId?: string
  signal?: AbortSignal
}

export async function api<T>(path: string, schema: z.ZodType<T>, options: Options = {}): Promise<T> {
  if (!apiOrigin) throw new ApiError("NETWORK", 0)
  const controller = new AbortController()
  const abort = () => controller.abort()
  options.signal?.addEventListener("abort", abort, { once: true })
  if (options.signal?.aborted) abort()
  const timer = setTimeout(abort, 5500)
  try {
    const response = await fetch(`${apiOrigin}${path}`, {
      method: options.body === undefined ? "GET" : "POST",
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...(options.operationId ? { "Idempotency-Key": options.operationId } : {}),
      },
    })
    const json: unknown = await response.json().catch(() => undefined)
    if (!response.ok) {
      const error = failure.safeParse(json)
      throw new ApiError(
        error.success ? error.data.code : "DEFAULT",
        response.status,
        error.success ? error.data.correlationId : undefined,
        error.success ? error.data.fieldErrors : undefined,
      )
    }
    const result = schema.safeParse(json)
    if (!result.success) throw new ApiError("DEFAULT", 502)
    return result.data
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError("NETWORK", 0)
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", abort)
  }
}
