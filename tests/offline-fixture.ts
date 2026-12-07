import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import type pg from "pg"
import { clockReceipt } from "../src/domain/clock.ts"
import { type client, decode } from "./fixture.ts"

export const hour = 3_600_000
export const accept = { outcome: "accepted", reason: "Verified both device captures" }
export const excludePair = { outcome: "excluded", includeStart: true, reason: "Duplicate of an accepted pair" }
export const approval = { decision: "approved", reason: "Verified total time" }

/** Sends a clock-in and its dependent clock-out the way the device outbox does, keeping both operation keys. */
export async function devicePair(
  member: ReturnType<typeof client>,
  locationId: string,
  start: string,
  end: string,
) {
  const inKey = randomUUID()
  const outKey = randomUUID()
  const clockIn = { locationId, kind: "clock_in", capturedAt: start }
  const clockOut = { locationId, kind: "clock_out", capturedAt: end, dependsOn: inKey }
  const first = decode(clockReceipt, await member.send("/v1/observations", clockIn, inKey))
  const last = decode(clockReceipt, await member.send("/v1/observations", clockOut, outKey))
  assert.equal(first.outcome, "awaiting_review")
  assert.equal(last.outcome, "awaiting_review")
  return {
    inKey,
    outKey,
    clockIn,
    clockOut,
    first,
    last,
    path: `/v1/observations/${last.outcome === "awaiting_review" ? last.observation.id : ""}/reconcile`,
  }
}

/** Parses the quoted CSV the export route writes. Header first, then one row per interval. */
export function csvRows(contents: string) {
  return contents
    .split("\r\n")
    .filter(Boolean)
    .map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((match) => (match[1] ?? "").replaceAll('""', '"')))
}

/**
 * Independent oracle. Reads the frozen revision's intervals through a separate owner connection and recomputes
 * elapsed time from stored instants. It also computes the wall-clock difference in the business time zone, which
 * differs from elapsed time exactly when a DST change falls inside the interval.
 */
export async function storedRevision(owner: pg.Pool, periodId: string, revision: number, zone: string) {
  const { rows } = await owner.query<{ entry: string; elapsedMs: string; wallMs: string }>(
    `SELECT line->>'entryId' AS entry,
       (EXTRACT(EPOCH FROM ((line->>'endsAt')::timestamptz - (line->>'startsAt')::timestamptz)) * 1000)::bigint AS "elapsedMs",
       (EXTRACT(EPOCH FROM (((line->>'endsAt')::timestamptz AT TIME ZONE $3)
         - ((line->>'startsAt')::timestamptz AT TIME ZONE $3))) * 1000)::bigint AS "wallMs"
     FROM timesheet_versions v CROSS JOIN LATERAL jsonb_array_elements(v.intervals) AS line
     WHERE v.timesheet_id = $1 AND v.revision = $2 ORDER BY line->>'startsAt'`,
    [periodId, revision, zone],
  )
  const lines = rows.map((row) => ({
    entry: row.entry,
    elapsedMs: Number(row.elapsedMs),
    wallMs: Number(row.wallMs),
  }))
  return { lines, totalMs: lines.reduce((sum, line) => sum + line.elapsedMs, 0) }
}

export async function ledgerCounts(owner: pg.Pool) {
  const { rows } = await owner.query<Record<string, number>>(
    `SELECT (SELECT count(*)::int FROM time_observations) AS observations,
            (SELECT count(*)::int FROM time_entries) AS entries,
            (SELECT count(*)::int FROM time_observation_resolutions WHERE resolution = 'accepted') AS accepted,
            (SELECT count(*)::int FROM timesheet_versions) AS versions,
            (SELECT count(*)::int FROM timesheet_reviews WHERE decision = 'approved') AS approvals,
            (SELECT count(*)::int FROM audit_events WHERE action = 'clock.observation') AS captured`,
  )
  return rows[0]
}
