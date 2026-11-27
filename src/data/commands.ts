import { randomUUID } from "expo-crypto"
import { useRef, useState } from "react"
import type { z } from "zod"
import { api, ApiError } from "./api"

export function useCommand(token?: string) {
  const pending = useRef<{ input: string; key: string } | null>(null)
  const busy = useRef(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<ApiError>()
  async function run<T>(path: string, schema: z.ZodType<T>, body: unknown): Promise<T | undefined> {
    if (busy.current) return
    busy.current = true
    const input = JSON.stringify([path, body])
    const previous = pending.current
    const key = previous?.input === input ? previous.key : randomUUID()
    pending.current = { input, key }
    setError(undefined)
    setWorking(true)
    try {
      const result = await api(path, schema, { token, body, operationId: key })
      pending.current = null
      return result
    } catch (failure) {
      const issue = failure instanceof ApiError ? failure : new ApiError("DEFAULT", 500)
      if (issue.status >= 400 && issue.status < 500 && issue.status !== 429) pending.current = null
      setError(issue)
    } finally {
      busy.current = false
      setWorking(false)
    }
  }
  return { run, working, error, clearError: () => setError(undefined) }
}
