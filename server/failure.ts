export class HttpFailure extends Error {
  readonly status: number
  readonly code: string
  readonly fieldErrors?: string[]

  constructor(status: number, code: string, message: string, fieldErrors?: string[]) {
    super(message)
    this.status = status
    this.code = code
    this.fieldErrors = fieldErrors
  }
}

export const missing = () => new HttpFailure(404, "NOT_FOUND", "This resource is unavailable.")
export const forbidden = () => new HttpFailure(403, "FORBIDDEN", "This account cannot perform that action.")
export const unauthorized = () => new HttpFailure(401, "UNAUTHORIZED", "Sign in to continue.")
export const conflict = (code: string, message: string) => new HttpFailure(409, code, message)

export function pgCode(error: unknown) {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : ""
}
