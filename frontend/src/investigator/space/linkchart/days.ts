// The days of the "as of" slider: from the first board to today, in UTC.

const ISO_DATE_LENGTH = 10;
/** The "as of" slider goes back at most this many days. */
const MAX_CHART_DAYS = 400;

function isoDay(d: Date): string {
  return d.toISOString().slice(0, ISO_DATE_LENGTH);
}

/** Days from the first board to today, for the "as of" slider (UTC dates): at most the last 400, so the
 * slider always ends at today. */
export function chartDays(first: string | null, today = new Date()): string[] {
  if (!first) return [isoDay(today)];
  const out: string[] = [];
  const end = isoDay(today);
  const earliest = new Date(`${end}T00:00:00Z`);
  earliest.setUTCDate(earliest.getUTCDate() - (MAX_CHART_DAYS - 1));
  const firstDay = new Date(`${first.slice(0, ISO_DATE_LENGTH)}T00:00:00Z`);
  const d = firstDay < earliest ? earliest : firstDay;
  while (out.length < MAX_CHART_DAYS) {
    const day = isoDay(d);
    out.push(day);
    if (day >= end) break;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** A day ("2026-09-21") as the slider shows it: "Sep 21" in the viewer's language. */
export function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
