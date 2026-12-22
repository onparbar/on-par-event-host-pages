import { detectEntertainmentConflicts, validEntertainmentInterval } from "@/lib/entertainment/domain";
import { ENTERTAINMENT_CATEGORY_LABELS, getEntertainmentResource } from "@/lib/entertainment/resources";
import type { EntertainmentReservation } from "@/lib/entertainment/types";

function resourceNumber(row: EntertainmentReservation) {
  const resource = getEntertainmentResource(row.resourceId);
  if (resource?.category !== row.resourceCategory || !row.resourceId.startsWith(`${row.resourceCategory}-`)) return 0;
  return Number(row.resourceId.split("-").at(-1)) || 0;
}

export function groupedResources(
  reservations: EntertainmentReservation[],
  conflictIds: ReadonlySet<string>,
) {
  // A stacked resource row is taller, even outside the overlapping time range.
  const stacked = new Set(detectEntertainmentConflicts(reservations).map((conflict) => conflict.resourceId));
  const groups = new Map<string, EntertainmentReservation[]>();
  const runs = new Map<string, EntertainmentReservation[]>();
  const ordered = reservations.filter((row) => row.active && resourceNumber(row))
    .sort((a, b) => resourceNumber(a) - resourceNumber(b));

  for (const row of ordered) {
    const partyId = (row.tripleseatEventId || row.localEventId)?.trim();
    if (!partyId || partyId.startsWith("manual:") || conflictIds.has(row.id) ||
      stacked.has(row.resourceId) || !validEntertainmentInterval(row.startAt, row.endAt)) continue;

    // Auto-assignment warnings include individual lane names, so compare their codes.
    const key = JSON.stringify([
      row.source, row.tripleseatEventId, row.localEventId, row.eventName, row.resourceCategory,
      row.operatingDate, Date.parse(row.startAt), Date.parse(row.endAt), row.eventColor,
      row.manualOverride, row.hasSourceUpdate, row.needsReview, row.autoAssigned,
      row.startTimeSource, row.reviewIssues.map((issue) => issue.code).sort(), row.notes,
    ]);
    const run = runs.get(key);
    if (!run || resourceNumber(run[run.length - 1]) + 1 !== resourceNumber(row)) {
      runs.set(key, [row]);
      continue;
    }
    run.push(row);
    groups.set(run[0].id, run);
    groups.set(row.id, []);
  }
  return groups;
}

export function resourceRange(rows: EntertainmentReservation[]) {
  const first = rows[0];
  if (!first) return "";
  const start = resourceNumber(first);
  if (!start) return first.resourceName;
  const end = resourceNumber(rows[rows.length - 1]);
  return `${ENTERTAINMENT_CATEGORY_LABELS[first.resourceCategory]} ${start}${end === start ? "" : `–${end}`}`;
}

export function blockLabel(name: string, width: number) {
  const label = name.trim();
  if (!label || width < 10) return "";
  const letters = Array.from(label);
  const size = (text: string[]) => text.reduce((sum, letter) => sum + (/[A-Z]/.test(letter) ? 9 : 7), 0);
  if (size(letters) <= width) return label;
  const words = label.split(/\s+/);
  if (size(Array.from(words[0])) <= width && words.length > 1) return words[0];
  const initials = words.length > 1 ? words.map((word) => Array.from(word)[0]) : letters;
  return initials.slice(0, Math.floor(width / 9)).join("").toUpperCase();
}

export function blockTextColor(hex: string) {
  // Choose the higher contrast after compositing the 80% fill over white.
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel = 0.2 + 0.8 * Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#000000" : "#FFFFFF";
}
