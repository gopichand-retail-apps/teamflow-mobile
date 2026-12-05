import assert from "node:assert/strict"
import test, { after, type TestContext } from "node:test"
import { sessionResult } from "../src/domain/contracts.ts"
import { disposeDevice, openDevice } from "./device-fixture.ts"
import { decode, enroll, expectFailure, testPassword } from "./fixture.ts"
import { periodFixture } from "./timesheet-fixture.ts"

after(disposeDevice)

const at = (hour: number) => `2026-10-06T${String(hour).padStart(2, "0")}:00:00.000Z`

async function sharedDevice(t: TestContext) {
  const fixture = await periodFixture(t)
  const { api, admin, staff, location, input, open, db } = fixture
  const second = await enroll(admin, api.origin, "second-worker", "staff", location.id)
  const device = await openDevice(t, api.origin)
  const members = {
    first: { handle: staff.input.handle, user: await staff.member.me(), client: staff.member },
    second: { handle: second.input.handle, user: await second.member.me(), client: second.member },
  }
  const signIn = async (who: "first" | "second") => {
    const { token } = decode(
      sessionResult,
      await open.send("/v1/auth/sign-in", {
        business: input.business,
        handle: members[who].handle,
        password: testPassword,
      }),
    )
    return token
  }
  const delivered = async (memberId: string) =>
    (
      await db.owner.query<{ kind: string }>(
        "SELECT kind FROM time_observations WHERE employee_id = $1 ORDER BY captured_at",
        [memberId],
      )
    ).rows.map((row) => row.kind)
  const shift = async (who: "first" | "second", from: number, to: number) => {
    const scope = await device.outbox.clockScope(members[who].user)
    const clockIn = await device.outbox.enqueuePunch(scope, {
      kind: "clock_in",
      locationId: location.id,
      capturedAt: at(from),
    })
    await device.outbox.enqueuePunch(scope, {
      kind: "clock_out",
      locationId: location.id,
      capturedAt: at(to),
      dependsOn: clockIn,
    })
    return scope
  }
  const flush = async (who: "first" | "second", token: string) =>
    device.sync.flushClock(await device.outbox.clockScope(members[who].user), token, new AbortController().signal)
  return { ...fixture, device, members, signIn, delivered, shift, flush }
}

/**
 * Invariant: queued device work belongs to the member who captured it. Signing out removes the credential and
 * nothing else; the next member to sign in on the same device neither sees nor submits it.
 * Challenge: two members share one device and one on-disk outbox, each with queued punches, across sign-outs and a
 * relaunch. Oracle: the observations the server recorded per member, read over a separate owner connection.
 */
test("TF5 queued punches survive sign-out and are seen and delivered only by the member who captured them", async (t) => {
  const { device, members, location, signIn, delivered, shift, flush } = await sharedDevice(t)
  const { outbox } = device
  const [first, second] = [members.first.user, members.second.user]
  const [firstScope, secondScope] = [await outbox.clockScope(first), await outbox.clockScope(second)]
  assert.notEqual(firstScope, secondScope)
  assert.match(firstScope, /^[0-9a-f]{64}$/)

  // The first member records a shift with no connection and signs out.
  await shift("first", 14, 16)
  assert.deepEqual(await outbox.staffQueueCounts(first), { clock: 2, tasks: 0, rejected: 0 })
  assert.equal((await members.first.client.send("/v1/auth/logout", {})).status, 200)
  expectFailure(await members.first.client.send("/v1/me"), 401, "UNAUTHORIZED")
  assert.deepEqual(
    await outbox.staffQueueCounts(first),
    { clock: 2, tasks: 0, rejected: 0 },
    "sign-out kept the queue",
  )

  // The second member signs in on the same device: nothing of the first member is visible or sendable.
  const secondToken = await signIn("second")
  assert.deepEqual(await outbox.queuedPunches(secondScope), [])
  assert.deepEqual(await outbox.staffQueueCounts(second), { clock: 0, tasks: 0, rejected: 0 })
  await flush("second", secondToken)
  assert.deepEqual(await delivered(first.member.id), [], "the second member's sync sent nothing of the first")
  assert.deepEqual(await delivered(second.member.id), [])

  // The second member queues their own punch, signs out, and the first member returns.
  await outbox.enqueuePunch(secondScope, { kind: "clock_in", locationId: location.id, capturedAt: at(18) })
  assert.equal((await members.second.client.send("/v1/auth/logout", {})).status, 200)
  const firstToken = await signIn("first")
  assert.deepEqual(
    (await outbox.queuedPunches(firstScope)).map((item) => item.punch.kind),
    ["clock_in", "clock_out"],
    "the first member sees only their own two punches",
  )

  // A relaunch loses every in-memory value; the encrypted rows and the keystore remain.
  const relaunched = await device.restart()
  assert.deepEqual(
    (await relaunched.queuedPunches(firstScope)).map((item) => item.punch.kind),
    ["clock_in", "clock_out"],
  )
  assert.equal((await relaunched.queuedPunches(secondScope)).length, 1)

  // The first member's sync sends the first member's two punches and leaves the second member's punch queued.
  await flush("first", firstToken)
  assert.deepEqual(await delivered(first.member.id), ["clock_in", "clock_out"])
  assert.deepEqual(
    await delivered(second.member.id),
    [],
    "the first member's session never sent the second's punch",
  )
  assert.deepEqual(await outbox.queuedPunches(firstScope), [])
  assert.deepEqual(await outbox.staffQueueCounts(second), { clock: 1, tasks: 0, rejected: 0 })

  // The second member signs in again and delivers their own punch under their own session.
  await flush("second", await signIn("second"))
  assert.deepEqual(await delivered(second.member.id), ["clock_in"])
  assert.deepEqual(await outbox.staffQueueCounts(second), { clock: 0, tasks: 0, rejected: 0 })
})

/**
 * Invariant: the 50-record bound limits one member's pending work, not the device. A member who signs out with a
 * full queue must not stop the next member from recording time, because the next member cannot see or clear it.
 * Challenge: fill the first member's queue to the bound, then capture as the second member and as the first again.
 * Oracle: per-member row counts read straight from the outbox table.
 */
test("TF5 a full queue limits only its own member, on a device shared with the next shift", async (t) => {
  const { device, members, location } = await sharedDevice(t)
  const { outbox } = device
  const [firstScope, secondScope] = [
    await outbox.clockScope(members.first.user),
    await outbox.clockScope(members.second.user),
  ]
  const punch = (hour: number) => ({
    kind: "clock_in" as const,
    locationId: location.id,
    capturedAt: `2026-10-06T${String(hour).padStart(2, "0")}:00:00.000Z`,
  })
  for (let n = 0; n < 50; n++) await outbox.enqueuePunch(firstScope, punch(n % 24))
  await assert.rejects(
    outbox.enqueuePunch(firstScope, punch(1)),
    (error: { code?: string; status?: number }) => error.code === "CLOCK_QUEUE_FULL" && error.status === 409,
  )

  // The next member on the device is not locked out, and the tasks queue shares the member's single bound.
  await outbox.enqueuePunch(secondScope, punch(2))
  assert.deepEqual(await outbox.staffQueueCounts(members.second.user), { clock: 1, tasks: 0, rejected: 0 })
  assert.deepEqual(await outbox.staffQueueCounts(members.first.user), { clock: 50, tasks: 0, rejected: 0 })
  await assert.rejects(
    outbox.enqueueDeviceItem(await outbox.taskQueueScope(members.first.user), { note: "one more" }),
    (error: { code?: string }) => error.code === "CLOCK_QUEUE_FULL",
  )
  await outbox.enqueueDeviceItem(await outbox.taskQueueScope(members.second.user), { note: "second member task" })
  assert.deepEqual(await outbox.staffQueueCounts(members.second.user), { clock: 1, tasks: 1, rejected: 0 })
})

test("TF5 a lost device key fails closed and rows cannot be moved between operations", async (t) => {
  const { device, shift } = await sharedDevice(t)
  const { outbox, keystore } = device
  const scope = await shift("first", 14, 16)
  const [one, two] = await outbox.queuedPunches(scope)
  assert.ok(one && two)

  // A sealed payload is bound to its own scope and operation, so swapping two rows is detected, not accepted.
  device.row(
    "UPDATE clock_outbox SET sealed = (SELECT sealed FROM clock_outbox WHERE operation_id = ?) WHERE operation_id = ?",
    one.operationId,
    two.operationId,
  )
  await assert.rejects(outbox.queuedPunches(scope))

  // Without the keystore entry nothing is decrypted and the app reports a storage fault.
  keystore.clear()
  await assert.rejects(outbox.queuedPunches(scope), (error: { code?: string }) => error.code === "CLOCK_STORAGE")
})
