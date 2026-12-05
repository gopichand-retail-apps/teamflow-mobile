import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
  CryptoDigestAlgorithm,
  digestStringAsync,
  randomUUID,
} from "expo-crypto"
import * as SecureStore from "expo-secure-store"
import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite"
import { z } from "zod"
import { observationInput, type Punch } from "../domain/clock"
import type { User } from "../domain/contracts"
import { ApiError } from "./api"
import { environmentScope } from "./environment"

const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const rowPayload = z.strictObject({ punch: observationInput })
type Row = { operationId: string; sealed: string; rejected: string | null }
export type QueuedPunch = Pick<Row, "operationId" | "rejected"> & { punch: Punch }

let database: Promise<SQLiteDatabase> | undefined
function outbox() {
  database ??= openDatabaseAsync("teamflow-clock.db", { enableChangeListener: false })
    .then(async (db) => {
      await db.execAsync(`PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 2000;
      CREATE TABLE IF NOT EXISTS clock_outbox (
        seq INTEGER PRIMARY KEY, scope TEXT NOT NULL, operation_id TEXT NOT NULL, sealed TEXT NOT NULL, rejected TEXT,
        UNIQUE (scope, operation_id)
      );`)
      return db
    })
    .catch((error: unknown) => {
      database = undefined
      throw error
    })
  return database
}

export async function taskQueueScope(user: User) {
  return `tasks-${await clockScope(user)}`
}

export function clockScope(user: User) {
  return digestStringAsync(
    CryptoDigestAlgorithm.SHA256,
    `${environmentScope}:${user.business.id}:${user.member.id}`,
  )
}

const keyName = (scope: string) => `teamflow-clock-v1-${scope}`
const associatedData = (scope: string, operationId: string) => encoder.encode(`clock-v1:${scope}:${operationId}`)

// Serialize app-side writes and key creation so a second tap or a concurrent sign-out cannot orphan a row.
let writes: Promise<unknown> = Promise.resolve()
function serialize<T>(work: () => Promise<T>) {
  const result = writes.then(work)
  writes = result.catch(() => undefined)
  return result
}

async function keyFor(scope: string, create: boolean) {
  const name = keyName(scope)
  const stored = await SecureStore.getItemAsync(name, secureOptions)
  if (stored) return AESEncryptionKey.import(stored, "base64")
  if (!create) throw new ApiError("CLOCK_STORAGE", 0)
  const key = await AESEncryptionKey.generate()
  await SecureStore.setItemAsync(name, await key.encoded("base64"), secureOptions)
  return key
}

export async function queuedDeviceItems<T>(scope: string, schema: z.ZodType<T>) {
  const db = await outbox()
  const rows = await db.getAllAsync<Row>(
    "SELECT operation_id AS operationId, sealed, rejected FROM clock_outbox WHERE scope = ? ORDER BY seq",
    scope,
  )
  if (!rows.length) return []
  const key = await keyFor(scope, false)
  return Promise.all(
    rows.map(async (row) => {
      const payload = await aesDecryptAsync(AESSealedData.fromCombined(row.sealed), key, {
        additionalData: associatedData(scope, row.operationId),
      })
      const value = schema.parse(JSON.parse(decoder.decode(payload)))
      return { operationId: row.operationId, rejected: row.rejected, value }
    }),
  )
}

export async function queuedPunches(scope: string): Promise<QueuedPunch[]> {
  const entries = await queuedDeviceItems(scope, rowPayload)
  return entries.map(({ operationId, rejected, value }) => ({ operationId, rejected, punch: value.punch }))
}

export function enqueuePunch(scope: string, punch: Punch) {
  return enqueueDeviceItem(scope, { punch })
}

export function enqueueDeviceItem(scope: string, value: unknown) {
  return serialize(() => insertItem(scope, value))
}

export function beginDeviceIntent<T>(scope: string, value: T, schema: z.ZodType<T>) {
  return serialize(async () => {
    const [previous] = await queuedDeviceItems(scope, schema)
    if (previous) return previous
    const operationId = await insertItem(scope, value)
    return { operationId, value, rejected: null }
  })
}

// Every scope ends with its member's SHA-256 digest: the bare digest, or a `tasks-` / `task-create-` prefix on it.
// The bound counts that member's clock, task and task-creation records together, and nobody else's. Another member
// cannot see or clear a previous member's queue, so a shared device must not let it block them.
const digestLength = 64
const pendingLimit = 50

async function insertItem(scope: string, value: unknown) {
  const db = await outbox()
  const operationId = randomUUID()
  const sealed = await sealItem(scope, operationId, value, true)
  const added = await db.runAsync(
    `INSERT INTO clock_outbox(scope, operation_id, sealed)
       SELECT ?, ?, ? WHERE (SELECT count(*) FROM clock_outbox WHERE substr(scope, -${digestLength}) = ?) < ${pendingLimit}`,
    scope,
    operationId,
    sealed,
    scope.slice(-digestLength),
  )
  if (!added.changes) throw new ApiError("CLOCK_QUEUE_FULL", 409)
  return operationId
}

async function sealItem(scope: string, operationId: string, value: unknown, create: boolean) {
  const key = await keyFor(scope, create)
  const sealed = await aesEncryptAsync(encoder.encode(JSON.stringify(value)), key, {
    additionalData: associatedData(scope, operationId),
  })
  return sealed.combined("base64")
}

export function replaceDeviceItem(scope: string, operationId: string, value: unknown) {
  return serialize(async () => {
    const db = await outbox()
    const sealed = await sealItem(scope, operationId, value, false)
    await db.runAsync(
      "UPDATE clock_outbox SET sealed = ?, rejected = NULL WHERE scope = ? AND operation_id = ?",
      sealed,
      scope,
      operationId,
    )
  })
}

export function settlePunch(scope: string, operationId: string, rejected?: string) {
  return serialize(async () => {
    const db = await outbox()
    if (rejected) {
      await db.runAsync(
        "UPDATE clock_outbox SET rejected = ? WHERE scope = ? AND operation_id = ?",
        rejected,
        scope,
        operationId,
      )
    } else {
      await db.runAsync("DELETE FROM clock_outbox WHERE scope = ? AND operation_id = ?", scope, operationId)
    }
  })
}

export async function staffQueueCounts(user: User) {
  const clock = await clockScope(user)
  const tasks = `tasks-${clock}`
  const db = await outbox()
  const counts = await db.getFirstAsync<{ clock: number; tasks: number; rejected: number }>(
    `SELECT count(CASE WHEN scope = ? THEN 1 END) AS clock,
            count(CASE WHEN scope = ? THEN 1 END) AS tasks,
            count(rejected) AS rejected
     FROM clock_outbox WHERE scope IN (?, ?)`,
    clock,
    tasks,
    clock,
    tasks,
  )
  if (!counts) throw new ApiError("CLOCK_STORAGE", 0)
  return counts
}
