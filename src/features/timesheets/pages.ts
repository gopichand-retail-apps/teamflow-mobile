import { ApiError } from "../../data/api"

export function reviewPagePath(path: string, cursor: string) {
  return cursor ? `${path}?${new URLSearchParams({ cursor }).toString()}` : path
}

export function scopeChanged(error: unknown) {
  return error instanceof ApiError && (error.code === "INVALID_CURSOR" || [401, 403, 404].includes(error.status))
}
