import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"
import type pg from "pg"
import { databaseUrl, inTransaction, openDatabase } from "../server/db.ts"
import { type ServerIdentity, teamflowServer } from "../server/http.ts"
import { issueBootstrap } from "../server/identity.ts"
import { migrate } from "../server/migrate.ts"
import { idResult, meResult, sessionResult, shift, shiftPage } from "../src/domain/contracts.ts"
import type { z } from "zod"

export const testPassword = "local-test-only-2026"
export const windowQuery = "?from=2026-10-01T00%3A00%3A00Z&to=2026-11-30T00%3A00%3A00Z"

export async function databaseFixture() {
  const adminUrl = new URL(databaseUrl(process.env.TEAMFLOW_TEST_DATABASE_ADMIN_URL, "admin"))
  const applicationUrl = new URL(databaseUrl(process.env.TEAMFLOW_TEST_DATABASE_URL, "local"))
  assert.equal(applicationUrl.host, adminUrl.host)
  assert.equal(applicationUrl.username, "teamflow_app")
  assert.equal(adminUrl.username, "teamflow_migrator")
  const name = `teamflow_test_${randomUUID().replaceAll("-", "")}`
  const administration = openDatabase(adminUrl.toString())
  const administrativeTarget = adminUrl.toString()
  let created = false
  try {
    await administration.query(`CREATE DATABASE ${name}`)
    created = true
    await administration.query(`REVOKE CONNECT ON DATABASE ${name} FROM PUBLIC`)
    await administration.query(`GRANT CONNECT ON DATABASE ${name} TO teamflow_app`)
  } catch (error) {
    if (created) await administration.query(`DROP DATABASE ${name}`)
    throw error
  } finally {
    await administration.end()
  }
  adminUrl.pathname = name
  applicationUrl.pathname = name
  const openOwner = () => openDatabase(databaseUrl(adminUrl.toString(), "test"))
  return {
    owner: openOwner(),
    openOwner,
    openApp: () => openDatabase(databaseUrl(applicationUrl.toString(), "test")),
    close: async () => {
      const cleanup = openDatabase(administrativeTarget)
      try {
        await cleanup.query(`DROP DATABASE ${name}`)
      } finally {
        await cleanup.end()
      }
    },
  }
}

export async function apiFixture(pool: pg.Pool, freshConnections = false, identity?: ServerIdentity) {
  const server = teamflowServer(pool, undefined, identity)
  if (freshConnections) server.maxRequestsPerSocket = 1
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${address.port}`
  return {
    origin,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
      await pool.end()
    },
  }
}

export type Result = { status: number; body: unknown }
export const decode = <T>(schema: z.ZodType<T>, reply: Result) => {
  assert.equal(reply.status, 200, JSON.stringify(reply.body))
  return schema.parse(reply.body)
}

export function client(origin: string, token?: string) {
  async function send(path: string, body?: unknown, operationId = randomUUID() as string): Promise<Result> {
    const write = body !== undefined
    const response = await fetch(`${origin}${path}`, {
      method: write ? "POST" : "GET",
      headers: {
        ...(write ? { "Content-Type": "application/json", "Idempotency-Key": operationId } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: write ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    })
    return { status: response.status, body: await response.json() }
  }
  return {
    send,
    me: async () => decode(meResult, await send("/v1/me")),
    shifts: async () => decode(shiftPage, await send(`/v1/shifts${windowQuery}`)).shifts,
    shift: async (id: string) => decode(shift, await send(`/v1/shifts/${id}`)),
  }
}

export async function firstBusiness(owner: pg.Pool, origin: string, schema?: number) {
  await migrate(owner, schema)
  await migrate(owner, schema)
  const code = await inTransaction(owner, issueBootstrap)
  const open = client(origin)
  const input = {
    code,
    business: "fixture-north",
    businessName: "Fixture North",
    name: "Fixture Owner",
    handle: "owner",
    password: testPassword,
    location: { name: "Test Floor", zone: "America/Chicago" },
  }
  const { token } = decode(sessionResult, await open.send("/v1/auth/bootstrap", input))
  return { admin: client(origin, token), open, input }
}

export async function enroll(
  admin: ReturnType<typeof client>,
  origin: string,
  handle: string,
  role: "staff" | "supervisor",
  locationId: string,
) {
  const code = randomUUID()
  const invite = await admin.send("/v1/admin/enrollment-codes", { code, role, locationId })
  assert.equal(invite.status, 200, JSON.stringify(invite.body))
  const input = { code, handle, name: `Fixture ${handle}`, password: testPassword }
  const { token } = decode(sessionResult, await client(origin).send("/v1/auth/enroll", input))
  return { member: client(origin, token), input, token }
}

export async function addLocation(admin: ReturnType<typeof client>, name: string) {
  return decode(idResult, await admin.send("/v1/admin/locations", { name, zone: "America/Chicago" })).id
}

export async function grant(admin: ReturnType<typeof client>, memberId: string, locationId: string) {
  const reply = await admin.send(`/v1/admin/memberships/${memberId}/locations`, { locationId })
  assert.equal(reply.status, 200, JSON.stringify(reply.body))
}

export function expectFailure(reply: Result, status: number, code: string) {
  assert.equal(reply.status, status, JSON.stringify(reply.body))
  assert.equal((reply.body as { code?: string }).code, code)
}
