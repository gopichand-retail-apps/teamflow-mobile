import pg, { type PoolClient } from "pg"

export type Transaction = PoolClient

export function databaseUrl(value: string | undefined, kind: "local" | "test" | "admin") {
  if (!value) throw new Error("Missing TeamFlow database URL. Run the local setup.")
  const url = new URL(value)
  const expected =
    kind === "local" ? /^\/teamflow_local$/ : kind === "test" ? /^\/teamflow_test_[a-f0-9]+$/ : /^\/postgres$/
  if (
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    !url.username ||
    !url.password ||
    !expected.test(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new Error("TeamFlow requires an explicit dedicated loopback database URL.")
  }
  return url.toString()
}

export function openDatabase(connectionString: string) {
  return new pg.Pool({
    connectionString,
    max: 6,
    connectionTimeoutMillis: 2500,
    idleTimeoutMillis: 10000,
    statement_timeout: 4000,
    lock_timeout: 2500,
    idle_in_transaction_session_timeout: 5000,
  })
}

export async function inTransaction<T>(pool: pg.Pool, operation: (tx: Transaction) => Promise<T>): Promise<T> {
  const tx = await pool.connect()
  try {
    await tx.query("BEGIN")
    const result = await operation(tx)
    await tx.query("COMMIT")
    return result
  } catch (error) {
    await tx.query("ROLLBACK")
    throw error
  } finally {
    tx.release()
  }
}
