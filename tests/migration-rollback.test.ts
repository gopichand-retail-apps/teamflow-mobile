import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import test, { after } from "node:test"
import type pg from "pg"
import { meResult } from "../src/domain/contracts.ts"
import { apiFixture, decode, enroll, firstBusiness } from "./fixture.ts"
import { databaseFixture } from "./fixture.ts"
import { migrate } from "../server/migrate.ts"

const rollback = readFileSync(new URL("../deploy/rollback-008.sql", import.meta.url), "utf8")
const fixture = await databaseFixture()
const api = await apiFixture(fixture.openApp())
after(async () => {
  await api.close()
  await fixture.owner.end()
  await fixture.close()
})

/** An ordered fingerprint of every table that exists at schema v7, read independently of the application. */
async function fingerprint(pool: pg.Pool) {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'
        AND tablename NOT IN ('identity_links', 'link_codes', 'schema_migrations') ORDER BY 1`,
  )
  const result: Record<string, string> = {}
  for (const { name } of rows) {
    const data = await pool.query<{ row: string }>(`SELECT t::text AS row FROM "${name}" t ORDER BY 1`)
    result[name] = createHash("sha256")
      .update(data.rows.map((entry) => entry.row).join("\n"))
      .digest("hex")
  }
  return result
}
const version = async () =>
  (await fixture.owner.query("SELECT max(version)::int AS v FROM schema_migrations")).rows[0]?.v

/**
 * Invariant: migration 008 changes no existing record, and rolling it back returns the database to exactly the v7
 * state, but only while no connected sign-in data exists. Oracle: a hash of every v7 table before and after.
 */
test("TF8 migration 008 leaves every v7 record unchanged and rolls back exactly, until connected data exists", async () => {
  // A v7 database with real work in it: a business, a supervisor, staff and a draft shift with its audit trail.
  const { admin } = await firstBusiness(fixture.owner, api.origin, 7)
  const place = (await admin.me()).locations[0]
  assert.ok(place)
  const staff = await enroll(admin, api.origin, "rollback-staff", "staff", place.id)
  const lead = await enroll(admin, api.origin, "rollback-lead", "supervisor", place.id)
  const staffId = (await staff.member.me()).member.id
  const shift = await lead.member.send(
    "/v1/shifts",
    { locationId: place.id, employeeId: staffId, startLocal: "2026-12-07T09:00", endLocal: "2026-12-07T17:00" },
    randomUUID(),
  )
  assert.ok(shift.status < 300, JSON.stringify(shift.body))
  assert.equal(await version(), 7)
  const before = await fingerprint(fixture.owner)
  assert.ok(Object.keys(before).length >= 20)
  assert.ok(Object.values(before).length > 0)

  await migrate(fixture.owner)
  assert.equal(await version(), 8)
  assert.deepEqual(await fingerprint(fixture.owner), before, "migration 008 changed an existing record")
  assert.equal(decode(meResult, await staff.member.send("/v1/me")).member.id, staffId, "sign-in still works")

  // Rolling back with nothing connected restores the exact v7 shape and records.
  await fixture.owner.query(rollback)
  assert.deepEqual(await fingerprint(fixture.owner), before)
  const shape = await fixture.owner.query<{ nullable: string }>(
    `SELECT is_nullable AS nullable FROM information_schema.columns
      WHERE table_name = 'memberships' AND column_name = 'password_hash'`,
  )
  assert.equal(shape.rows[0]?.nullable, "NO", "password hashes are required again")
  assert.equal((await fixture.owner.query("SELECT to_regclass('public.identity_links') AS t")).rows[0]?.t, null)
  assert.equal(await version(), 7)
  assert.equal(decode(meResult, await staff.member.send("/v1/me")).member.id, staffId, "the v7 API still signs in")
  await assert.rejects(fixture.owner.query(rollback), /not at version 8/)

  // Forward again, then connect one person: the script now refuses, and nothing is removed.
  await migrate(fixture.owner)
  await fixture.owner.query(
    `INSERT INTO identity_links (issuer, subject, business_id, member_id, provider)
     SELECT 'https://issuer.example.org/auth/v1', $1, business_id, id, 'google' FROM memberships LIMIT 1`,
    [randomUUID()],
  )
  await assert.rejects(fixture.owner.query(rollback), /Connected sign-in data exists/)
  assert.equal((await fixture.owner.query("SELECT count(*)::int AS n FROM identity_links")).rows[0]?.n, 1)
  assert.equal(await version(), 8)

  // A member without a password has the same effect, so the NOT NULL rule is never forced on live rows.
  await fixture.owner.query("DELETE FROM identity_links")
  await fixture.owner.query("UPDATE memberships SET password_hash = NULL WHERE id = $1", [staffId])
  await assert.rejects(fixture.owner.query(rollback), /Connected sign-in data exists/)
  assert.equal(await version(), 8)
})
