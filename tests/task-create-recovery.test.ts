import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import test from "node:test"
import { task } from "../src/domain/tasks.ts"
import {
  addLocation,
  apiFixture,
  client,
  databaseFixture,
  decode,
  enroll,
  expectFailure,
  firstBusiness,
} from "./fixture.ts"

test("TF1 task creation survives a committed but missing reply and isolates fresh intents", async (t) => {
  const db = await databaseFixture()
  let api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin } = await firstBusiness(db.owner, api.origin)
  const place = (await admin.me()).locations[0]
  assert.ok(place)
  const otherPlace = await addLocation(admin, "Other Task Floor")
  const supervisor = await enroll(admin, api.origin, "intended-lead", "supervisor", place.id)
  const other = await enroll(admin, api.origin, "another-lead", "supervisor", otherPlace)
  const staff = await enroll(admin, api.origin, "intended-staff", "staff", place.id)
  const lead = await supervisor.member.me()
  const assigneeId = (await staff.member.me()).member.id
  const payload = {
    title: "Fixture intent",
    priority: "normal",
    dueAt: "2026-12-15T21:00:00Z",
    locationId: place.id,
    assigneeId,
  }
  const key = randomUUID()
  const path = "/v1/tasks"
  let created: ReturnType<typeof task.parse> | undefined
  let relayError: unknown
  const relay = createServer(async (_request, response) => {
    try {
      created = decode(task, await supervisor.member.send(path, payload, key))
    } catch (error) {
      relayError = error
    } finally {
      response.destroy()
    }
  })
  await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve))
  try {
    await assert.rejects(
      fetch(`http://127.0.0.1:${(relay.address() as AddressInfo).port}`, { signal: AbortSignal.timeout(5000) }),
    )
  } finally {
    await new Promise<void>((resolve) => relay.close(() => resolve()))
  }
  assert.ifError(relayError)
  assert.ok(created)

  await api.close()
  api = await apiFixture(db.openApp())
  const resumed = client(api.origin, supervisor.token)
  expectFailure(await client(api.origin, staff.token).send(path, payload, key), 403, "FORBIDDEN")
  expectFailure(await client(api.origin, other.token).send(path, payload, key), 404, "NOT_FOUND")
  const siteGrant = [lead.business.id, lead.member.id, place.id]
  await db.owner.query(
    "DELETE FROM location_grants WHERE business_id=$1 AND member_id=$2 AND location_id=$3",
    siteGrant,
  )
  const hidden = await resumed.send(path, payload, key)
  expectFailure(hidden, 404, "NOT_FOUND")
  assert.equal((hidden.body as { fieldErrors?: string[] }).fieldErrors, undefined)
  await db.owner.query(
    "INSERT INTO location_grants (business_id,member_id,location_id) VALUES ($1,$2,$3)",
    siteGrant,
  )
  expectFailure(
    await resumed.send(path, { ...payload, title: "Different input" }, key),
    409,
    "IDEMPOTENCY_CONFLICT",
  )
  assert.deepEqual(decode(task, await resumed.send(path, payload, key)), created)

  const counts = async () =>
    (
      await db.owner.query(`SELECT
    (SELECT count(*)::int FROM tasks) AS tasks,
    (SELECT count(*)::int FROM task_versions) AS versions,
    (SELECT count(*)::int FROM audit_events WHERE action='task.assigned') AS audits`)
    ).rows[0]
  assert.deepEqual(await counts(), { tasks: 1, versions: 1, audits: 1 })
  await db.owner.query("UPDATE command_receipts SET created_at=now() - interval '8 days' WHERE operation_id=$1", [
    key,
  ])
  expectFailure(await resumed.send(path, payload, key), 409, "REPLAY_EXPIRED")
  assert.deepEqual(await counts(), { tasks: 1, versions: 1, audits: 1 })
  const deliberate = decode(task, await resumed.send(path, payload, randomUUID()))
  assert.notEqual(deliberate.id, created.id)
  assert.equal(deliberate.title, created.title)
  assert.deepEqual(await counts(), { tasks: 2, versions: 2, audits: 2 })
})
