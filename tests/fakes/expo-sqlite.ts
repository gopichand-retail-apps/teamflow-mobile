// Node stand-in for expo-sqlite, backed by a real SQLite file so queued rows survive a simulated app restart.
import { join } from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"

export const storage: { root: string; opened: DatabaseSync[] } = { root: "", opened: [] }

export async function openDatabaseAsync(name: string, _options?: unknown) {
  const db = new DatabaseSync(join(storage.root, name))
  storage.opened.push(db)
  return {
    async execAsync(sql: string) {
      db.exec(sql)
    },
    async runAsync(sql: string, ...params: SQLInputValue[]) {
      const result = db.prepare(sql).run(...params)
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) }
    },
    // node:sqlite returns null-prototype rows. The native module returns plain objects.
    async getAllAsync<T>(sql: string, ...params: SQLInputValue[]) {
      return db
        .prepare(sql)
        .all(...params)
        .map((row) => ({ ...row })) as T[]
    },
    async getFirstAsync<T>(sql: string, ...params: SQLInputValue[]) {
      const row = db.prepare(sql).get(...params)
      return (row ? { ...row } : null) as T | null
    },
  }
}

export type SQLiteDatabase = Awaited<ReturnType<typeof openDatabaseAsync>>
