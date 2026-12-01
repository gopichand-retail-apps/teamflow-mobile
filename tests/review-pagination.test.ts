import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query"
import { migrate } from "../server/migrate.ts"
import { correctionPage, csvFile, periodList, periodPage, timesheet } from "../src/domain/timesheets.ts"
import { addLocation, decode, enroll, expectFailure, grant } from "./fixture.ts"
import { periodFixture } from "./timesheet-fixture.ts"

const path = "/v1/timesheets"
const pagePath = `${path}/page`
const cursor = (value: string) => `?cursor=${encodeURIComponent(value)}`
test("TF3 reaches all eligible weeks and correction 21 with scoped, retryable continuations", async (t) => {
  const { db, api, admin, supervisor, identity, location, insertEntry } = await periodFixture(t, 6)
  const annex = await addLocation(admin, "Outside grant")
  const remote = await enroll(admin, api.origin, "remote-worker", "staff", annex)
  const peer = await enroll(admin, api.origin, "page-peer", "staff", location.id)
  const reviewer = await enroll(admin, api.origin, "page-reviewer", "supervisor", location.id)
  const staffId = identity.member.id
  const peerId = (await peer.member.me()).member.id
  const remoteId = (await remote.member.me()).member.id
  const lead = (await supervisor.member.me()).member.id
  const business = identity.business.id
  const startsAt = "2024-01-01T13:00:00.000Z"
  const endsAt = "2024-01-01T14:00:00.000Z"
  const entryId = await insertEntry(startsAt, endsAt)
  const lines = JSON.stringify([{ entryId, startsAt, endsAt, originalStart: startsAt, originalEnd: endsAt }])
  const add = async (count: number, member: string, site: string, weekStart: string) => {
    const result = await db.owner.query<{ id: string }>(
      `WITH periods AS (
         INSERT INTO timesheets (business_id,id,employee_id,location_id,week_start,zone,from_at,to_at,current_revision)
         SELECT $1,gen_random_uuid(),$2,$3,week::date,$4,week,week + interval '1 week',1
         FROM generate_series($5::date,$5::date + ($6::int-1)*7,interval '1 week') week
         RETURNING business_id,id
       )
       INSERT INTO timesheet_versions (business_id,timesheet_id,revision,intervals)
       SELECT business_id,id,1,$7 FROM periods RETURNING timesheet_id AS id`,
      [business, member, site, location.zone, weekStart, count, lines],
    )
    return result.rows.map((row) => row.id)
  }
  const own = await add(35, staffId, location.id, "2024-01-01")
  const peers = await add(30, peerId, location.id, "2024-01-01")
  const outside = await add(4, remoteId, annex, "2024-01-01")
  const visible = new Set([...own, ...peers])
  const oldest = own[0]
  assert.ok(oldest)

  await db.owner.query(
    `INSERT INTO timesheet_reviews (business_id,timesheet_id,revision,reviewer_id,decision,reason)
     VALUES ($1,$2,1,$3,'approved','Fixture approval')`,
    [business, oldest, lead],
  )
  await db.owner.query(
    `INSERT INTO timesheet_corrections (business_id,timesheet_id,id,revision,entry_id,proposer_id,start_at,end_at,reason)
     SELECT $1,$2,gen_random_uuid(),1,$3,$4,$5,$6,'Fixture correction ' || n FROM generate_series(1,21) n`,
    [business, oldest, entryId, staffId, startsAt, endsAt],
  )
  const actor = supervisor.member
  const legacy = decode(periodList, await actor.send(path))
  assert.equal(legacy.length, 30)
  assert.ok(!legacy.some((item) => item.id === oldest))
  await migrate(db.owner)
  assert.deepEqual(decode(periodList, await actor.send(path)), legacy)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  t.after(() => queryClient.clear())
  const attempts: string[] = []
  const pages = new InfiniteQueryObserver(queryClient, {
    queryKey: ["periods"],
    initialPageParam: "",
    queryFn: async ({ pageParam }) => {
      attempts.push(pageParam)
      if (attempts.length === 2) throw new Error("Synthetic continuation transport failure")
      return decode(periodPage, await actor.send(pageParam ? pagePath + cursor(pageParam) : pagePath))
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
  const first = (await pages.refetch()).data?.pages[0]
  assert.ok(first?.nextCursor)
  assert.deepEqual(first.periods, legacy)
  const next = pagePath + cursor(first.nextCursor)
  const failed = await pages.fetchNextPage()
  assert.equal(failed.isFetchNextPageError, true)
  assert.deepEqual(failed.data?.pages, [first])
  const second = (await pages.fetchNextPage()).data?.pages[1]
  assert.ok(second?.nextCursor)
  assert.deepEqual(attempts, ["", first.nextCursor, first.nextCursor])
  const third = (await pages.fetchNextPage()).data?.pages[2]
  assert.ok(third)
  assert.equal(third.nextCursor, null)
  const all = [...first.periods, ...second.periods, ...third.periods].map((row) => row.id)
  assert.equal(all.length, 65)
  assert.deepEqual(new Set(all), visible)
  assert.ok(third.periods.some((item) => item.id === oldest))

  expectFailure(await reviewer.member.send(next), 400, "INVALID_CURSOR")
  expectFailure(await actor.send(`${pagePath}?cursor=bad`), 400, "INVALID_CURSOR")
  expectFailure(await actor.send(`${pagePath}?cursor=x&cursor=y`), 400, "INVALID_INPUT")
  const [newWeek] = await add(1, staffId, location.id, "2025-01-06")
  assert.deepEqual(decode(periodPage, await actor.send(next)), second)
  assert.equal(decode(periodPage, await actor.send(pagePath)).periods[0]?.id, newWeek)

  const history = `${path}/${oldest}/corrections`
  const detail = decode(timesheet, await actor.send(`${path}/${oldest}`))
  assert.equal(detail.corrections.length, 20)
  const proposals = decode(correctionPage, await actor.send(history))
  assert.equal(proposals.corrections.length, 20)
  assert.ok(proposals.nextCursor)
  const last = decode(correctionPage, await actor.send(history + cursor(proposals.nextCursor)))
  assert.equal(last.nextCursor, null)
  assert.equal(last.corrections.length, 1)
  assert.equal(new Set([...proposals.corrections, ...last.corrections].map((row) => row.id)).size, 21)
  const proposal = last.corrections[0]
  assert.ok(proposal)
  decode(
    timesheet,
    await reviewer.member.send(
      `${history}/${proposal.id}/review`,
      {
        expectedRevision: 1,
        decision: "returned",
        reason: "Reviewed the 21st correction",
      },
      randomUUID(),
    ),
  )
  const reviewed = decode(correctionPage, await actor.send(history + cursor(proposals.nextCursor)))
  assert.equal(reviewed.corrections[0]?.review?.decision, "returned")
  expectFailure(await peer.member.send(history), 404, "NOT_FOUND")
  expectFailure(await actor.send(`${path}/${outside[0]}`), 404, "NOT_FOUND")
  const adminPage = decode(periodPage, await admin.send(pagePath))
  assert.deepEqual(
    adminPage.periods.map((item) => item.id),
    [oldest],
  )
  assert.deepEqual(decode(timesheet, await admin.send(`${path}/${oldest}`)).corrections, [])
  expectFailure(await admin.send(history), 403, "FORBIDDEN")
  assert.match(
    decode(csvFile, await admin.send(`${path}/${oldest}/export`, { expectedRevision: 1 })).contents,
    /3600000/,
  )

  await grant(admin, lead, annex)
  expectFailure(await actor.send(next), 400, "INVALID_CURSOR")
  const expanded = decode(periodPage, await actor.send(pagePath))
  assert.ok(expanded.nextCursor)
  await db.owner.query("DELETE FROM location_grants WHERE business_id=$1 AND member_id=$2 AND location_id=$3", [
    business,
    lead,
    annex,
  ])
  expectFailure(await actor.send(pagePath + cursor(expanded.nextCursor)), 400, "INVALID_CURSOR")
  expectFailure(await actor.send(`${path}/${outside[0]}`), 404, "NOT_FOUND")
})
