import type { Period } from "../src/domain/timesheets.ts"
import { text } from "../src/shared/content.ts"

function cell(value: string | number) {
  const text = String(value)
  const escaped = typeof value === "string" && /^[\t\r\n ]*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text
  return `"${escaped.replaceAll('"', '""')}"`
}

export function periodCsv(period: Period) {
  const headers = [
    [
      text("csv.week"),
      text("csv.location"),
      text("csv.employee"),
      text("csv.zone"),
      text("csv.revision"),
      text("csv.entryId"),
      text("csv.originalStart"),
      text("csv.originalEnd"),
      text("csv.start"),
      text("csv.end"),
      text("csv.elapsed"),
    ],
  ]
  return {
    filename: `teamflow-${period.weekStart}-r${period.revision}.csv`,
    contents: [
      ...headers,
      ...period.intervals.map((line) => [
        period.weekStart,
        period.location.name,
        period.employee.name,
        period.location.zone,
        period.revision,
        line.entryId,
        line.originalStart,
        line.originalEnd,
        line.startsAt,
        line.endsAt,
        Date.parse(line.endsAt) - Date.parse(line.startsAt),
      ]),
      [],
    ]
      .map((row) => row.map(cell).join(","))
      .join("\r\n"),
  }
}
