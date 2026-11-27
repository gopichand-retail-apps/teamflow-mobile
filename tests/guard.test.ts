import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { digest } from "../server/credentials.ts"
import { databaseUrl, inTransaction } from "../server/db.ts"
import { idResult, sessionResult, shift, shiftPage } from "../src/domain/contracts.ts"
import {
  apiFixture,
  client,
  databaseFixture,
  decode,
  enroll,
  expectFailure,
  firstBusiness,
  testPassword,
  windowQuery,
} from "./fixture.ts"

test("database configuration rejects non-loopback and unrecognized targets", () => {
  for (const value of [
    undefined,
    "postgresql://app:pass@localhost:5753/teamflow_local",
    "postgresql://app:pass@127.0.0.1:5753/postgres",
    "postgresql://app:pass@127.0.0.1:5753/teamflow_local?options=x",
    "postgresql://app@127.0.0.1:5753/teamflow_local",
  ]) {
    assert.throws(() => databaseUrl(value, "local"))
  }
})

test("local API bounds input, rejects invalid sessions, and preserves receipts", async (t) => {
  const db = await databaseFixture()
  const api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin, open, input } = await firstBusiness(db.owner, api.origin)
  assert.deepEqual(await open.send("/healthz"), { status: 200, body: { ready: true } })
  const http = async (path: string, options: RequestInit) => {
    const response = await fetch(`${api.origin}${path}`, options)
    return { status: response.status, body: await response.json() }
  }
  expectFailure(await http("/v1/me", { headers: { Origin: "http://127.0.0.1:9000" } }), 400, "LOCAL_ONLY")
  expectFailure(await http("/v1/me", { headers: { "Sec-Fetch-Site": "cross-site" } }), 400, "LOCAL_ONLY")
  expectFailure(await http("/v1/auth/sign-in", { method: "POST", body: "test" }), 415, "UNSUPPORTED_TYPE")
  const json = { "Content-Type": "application/json" }
  expectFailure(await http("/v1/auth/sign-in", { method: "POST", headers: json, body: "{" }), 400, "INVALID_JSON")
  expectFailure(
    await http("/v1/auth/sign-in", { method: "POST", headers: json, body: "a".repeat(8200) }),
    413,
    "BODY_TOO_LARGE",
  )
  expectFailure(
    await open.send("/v1/auth/sign-in", { business: "", handle: "", password: "" }),
    400,
    "INVALID_INPUT",
  )
  expectFailure(await client(api.origin, randomUUID()).send("/v1/me"), 401, "UNAUTHORIZED")
  const locationId = (await admin.me()).locations[0]?.id
  assert.ok(locationId)
  const missingKey = await admin.send("/v1/admin/locations", { name: "Outpost", zone: "UTC" }, "bad-key")
  expectFailure(missingKey, 400, "INVALID_INPUT")
  const operation = randomUUID()
  const body = { name: "Outpost", zone: "UTC" }
  const response = decode(idResult, await admin.send("/v1/admin/locations", body, operation))
  assert.deepEqual(decode(idResult, await admin.send("/v1/admin/locations", body, operation)), response)
  expectFailure(await admin.send("/v1/admin/locations", body), 409, "ALREADY_EXISTS")
  await db.owner.query(
    "UPDATE command_receipts SET created_at = now() - interval '8 days' WHERE operation_id = $1",
    [operation],
  )
  expectFailure(await admin.send("/v1/admin/locations", body, operation), 409, "REPLAY_EXPIRED")
  const staff = await enroll(admin, api.origin, "worker", "staff", locationId)
  const boss = await enroll(admin, api.origin, "lead", "supervisor", locationId)
  const employeeId = (await staff.member.me()).member.id
  expectFailure(await staff.member.send("/v1/roster"), 403, "FORBIDDEN")
  expectFailure(await boss.member.send(`/v1/shifts${windowQuery}&from=2026-11-01T00:00:00Z`), 400, "INVALID_INPUT")
  expectFailure(await boss.member.send(`/v1/shifts${windowQuery}&cursor=hello`), 400, "INVALID_CURSOR")
  expectFailure(
    await boss.member.send("/v1/shifts?from=2026-11-01T00:00:00Z&to=2026-11-01T00:00:00Z"),
    400,
    "INVALID_RANGE",
  )
  expectFailure(
    await boss.member.send("/v1/shifts", {
      startLocal: "2026-11-01T01:30",
      endLocal: "2026-11-01T04:00",
      locationId,
      employeeId,
    }),
    400,
    "AMBIGUOUS_LOCAL_TIME",
  )
  expectFailure(
    await boss.member.send("/v1/shifts", {
      startLocal: "2026-03-08T02:30",
      endLocal: "2026-03-08T06:00",
      locationId,
      employeeId,
    }),
    400,
    "INVALID_LOCAL_TIME",
  )
  const draft = decode(
    shift,
    await boss.member.send("/v1/shifts", {
      startLocal: "2026-11-01T01:30",
      startOffset: "-06:00",
      endLocal: "2026-11-01T04:00",
      locationId,
      employeeId,
    }),
  )
  assert.equal(draft.startsAt, "2026-11-01T07:30:00.000Z")
  const direct = db.openApp()
  try {
    assert.equal((await direct.query("SELECT id FROM shifts")).rowCount, 0)
    await inTransaction(direct, async (tx) => {
      const me = await staff.member.me()
      await tx.query(
        "SELECT set_config('teamflow.business',$1,true), set_config('teamflow.member',$2,true), set_config('teamflow.role','staff',true)",
        [me.business.id, me.member.id],
      )
      assert.equal((await tx.query("SELECT id FROM shifts")).rowCount, 0)
      assert.equal((await tx.query("SELECT shift_id FROM shift_revisions")).rowCount, 0)
    })
  } finally {
    await direct.end()
  }
  decode(shift, await boss.member.send(`/v1/shifts/${draft.id}/cancel`, { expectedRevision: 1 }))
  assert.deepEqual(await staff.member.shifts(), [])
  for (let index = 0; index < 30; index++) {
    await decode(
      shift,
      await boss.member.send("/v1/shifts", {
        startLocal: "2026-11-04T13:00",
        endLocal: "2026-11-04T14:00",
        locationId,
        employeeId,
      }),
    )
  }
  const page = decode(shiftPage, await boss.member.send(`/v1/shifts${windowQuery}`))
  assert.ok(page.nextCursor)
  assert.equal(page.shifts.length, 30)
  const next = decode(
    shiftPage,
    await boss.member.send(`/v1/shifts${windowQuery}&cursor=${encodeURIComponent(page.nextCursor)}`),
  )
  assert.equal(next.shifts.length, 1)
  assert.equal(next.nextCursor, null)
  assert.equal(new Set([...page.shifts, ...next.shifts].map(({ id }) => id)).size, 31)
  const { token } = decode(
    sessionResult,
    await open.send("/v1/auth/sign-in", {
      business: input.business,
      handle: "worker",
      password: testPassword,
    }),
  )
  await db.owner.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE digest = $1", [
    digest(token),
  ])
  expectFailure(await client(api.origin, token).send("/v1/me"), 401, "UNAUTHORIZED")
})
