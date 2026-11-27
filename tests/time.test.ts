import assert from "node:assert/strict"
import test from "node:test"
import { resolveShiftTime, scheduleWindow, ShiftTimeError, zonedEditValue } from "../src/domain/time.ts"

const zone = "America/Chicago"

test("TF-01 previews elapsed overnight duration across both DST transitions", () => {
  assert.equal(
    resolveShiftTime({ startLocal: "2026-10-31T22:00", endLocal: "2026-11-01T06:00" }, zone).elapsedMinutes,
    540,
  )
  assert.equal(
    resolveShiftTime({ startLocal: "2026-03-07T22:00", endLocal: "2026-03-08T06:00" }, zone).elapsedMinutes,
    420,
  )
  assert.deepEqual(
    resolveShiftTime(
      {
        startLocal: "2026-11-01T01:30",
        startOffset: "-05:00",
        endLocal: "2026-11-01T01:30",
        endOffset: "-06:00",
      },
      zone,
    ),
    { startsAt: "2026-11-01T06:30:00.000Z", endsAt: "2026-11-01T07:30:00.000Z", elapsedMinutes: 60 },
  )
  assert.deepEqual(zonedEditValue("2026-11-01T07:30:00.000Z", zone), {
    local: "2026-11-01T01:30",
    offset: "-06:00",
  })
  assert.deepEqual(scheduleWindow(zone, 0, 7, new Date("2026-10-31T12:00:00Z")), {
    from: "2026-10-26T05:00:00.000Z",
    to: "2026-11-02T06:00:00.000Z",
  })
  assert.deepEqual(scheduleWindow(zone, 0, 14, new Date("2026-10-31T02:00:00Z")), {
    from: "2026-10-30T05:00:00.000Z",
    to: "2026-11-13T06:00:00.000Z",
  })
})

test("TF-01 requires a real local time, an explicit repeated-hour offset and a bounded interval", () => {
  assert.throws(
    () => resolveShiftTime({ startLocal: "2026-11-01T01:30", endLocal: "2026-11-01T06:00" }, zone),
    (err) =>
      err instanceof ShiftTimeError && err.field === "startLocal" && err.choices?.join() === "-05:00,-06:00",
  )
  assert.throws(() => resolveShiftTime({ startLocal: "2026-03-08T02:30", endLocal: "2026-03-08T06:00" }, zone), {
    code: "INVALID_LOCAL_TIME",
    field: "startLocal",
  })
  assert.throws(() => resolveShiftTime({ startLocal: "2026-02-30T10:00", endLocal: "2026-03-08T06:00" }, zone), {
    code: "INVALID_LOCAL_TIME",
    field: "startLocal",
  })
  assert.throws(
    () =>
      resolveShiftTime(
        { startLocal: "2026-03-08T08:30", startOffset: "-06:00", endLocal: "2026-03-08T09:00" },
        zone,
      ),
    {
      code: "INVALID_LOCAL_TIME",
      field: "startLocal",
    },
  )
  assert.throws(() => resolveShiftTime({ startLocal: "2026-03-08T08:30", endLocal: "2026-03-08T06:00" }, zone), {
    code: "INVALID_INTERVAL",
    field: "endLocal",
  })
  assert.throws(() => resolveShiftTime({ startLocal: "2026-03-08T08:30", endLocal: "2026-03-10T06:00" }, zone), {
    code: "INVALID_INTERVAL",
    field: "endLocal",
  })
})
