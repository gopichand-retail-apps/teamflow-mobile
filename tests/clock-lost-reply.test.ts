import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import test from "node:test"
import { clockReceipt, clockSnapshot } from "../src/domain/clock.ts"
import { apiFixture, databaseFixture, decode, enroll, firstBusiness } from "./fixture.ts"

test("TF-02 recovers the exact clock receipt after a real connection closes before the reply", async (t) => {
  const db = await databaseFixture()
  const api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin } = await firstBusiness(db.owner, api.origin)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const { member } = await enroll(admin, api.origin, "clock-retry", "staff", location.id)
  const punch = {
    locationId: location.id,
    capturedAt: new Date().toISOString(),
    reason: "Connection drop fixture",
  }
  const operation = randomUUID()
  const state: { upstream?: Awaited<ReturnType<typeof member.send>>; error?: unknown } = {}
  const lost = createServer(async (_request, response) => {
    try {
      state.upstream = await member.send("/v1/time-entries/clock-in", punch, operation)
    } catch (error) {
      state.error = error
    } finally {
      response.destroy()
    }
  })
  await new Promise<void>((resolve) => lost.listen(0, "127.0.0.1", resolve))
  try {
    const address = lost.address() as AddressInfo
    await assert.rejects(
      fetch(`http://127.0.0.1:${address.port}`, { method: "POST", signal: AbortSignal.timeout(5000) }),
    )
    assert.ifError(state.error)
    assert.ok(state.upstream)
    const original = decode(clockReceipt, state.upstream)
    assert.deepEqual(
      decode(clockReceipt, await member.send("/v1/observations", { ...punch, kind: "clock_in" }, operation)),
      original,
    )
    const snapshot = decode(clockSnapshot, await member.send("/v1/clock"))
    assert.equal(snapshot.entries.length, 1)
    assert.equal(snapshot.observations.length, 0)
  } finally {
    await new Promise<void>((resolve) => lost.close(() => resolve()))
  }
})
