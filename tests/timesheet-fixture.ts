import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import type { TestContext } from "node:test"
import { apiFixture, databaseFixture, enroll, firstBusiness } from "./fixture.ts"

export async function periodFixture(t: TestContext, schema?: number) {
  const db = await databaseFixture()
  let api = await apiFixture(db.openApp())
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })
  const { admin, input, open } = await firstBusiness(db.owner, api.origin, schema)
  const location = (await admin.me()).locations[0]
  assert.ok(location)
  const staff = await enroll(admin, api.origin, "period-worker", "staff", location.id)
  const supervisor = await enroll(admin, api.origin, "period-reviewer", "supervisor", location.id)
  const identity = await staff.member.me()
  async function insertEntry(startsAt: string, endsAt: string | null) {
    const id = randomUUID()
    await db.owner.query(
      `INSERT INTO time_entries (business_id,id,employee_id,location_id,zone,exception_reason,version,
        started_at,start_captured_at,start_operation_id,ended_at,end_captured_at,end_operation_id)
        VALUES ($1,$2,$3,$4,$5,'Synthetic period witness',$6,$7,$7,$8,$9,$9,$10)`,
      [
        identity.business.id,
        id,
        identity.member.id,
        location?.id,
        location?.zone,
        endsAt ? 2 : 1,
        startsAt,
        randomUUID(),
        endsAt,
        endsAt ? randomUUID() : null,
      ],
    )
    return id
  }
  return {
    db,
    api,
    admin,
    open,
    input,
    staff,
    supervisor,
    identity,
    location,
    insertEntry,
    restart: async () => {
      await api.close()
      api = await apiFixture(db.openApp())
      return api.origin
    },
  }
}
