const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
/** Up to this many hours, a duration reads in hours and minutes; beyond it, in days and hours. */
const MAX_HOURS_SHOWN = 48;

/** "3 h 20 m", "2 d 4 h", "45 m"; "—" when nothing has been accepted yet. */
export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "—";
  const m = Math.round(seconds / SECONDS_PER_MINUTE);
  if (m < MINUTES_PER_HOUR) return `${m} m`;
  const h = Math.floor(m / MINUTES_PER_HOUR);
  if (h < MAX_HOURS_SHOWN) return `${h} h ${m % MINUTES_PER_HOUR} m`;
  return `${Math.floor(h / HOURS_PER_DAY)} d ${h % HOURS_PER_DAY} h`;
}
