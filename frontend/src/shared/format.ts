// Display formatting shared by every bundle: times, durations, sizes, initials, colours and labels.

import { ACTOR_NEUTRAL, ACTOR_PALETTE, AVATAR_NEUTRAL, AVATAR_PALETTE } from "./palettes";

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;
/** Less than this long ago reads "just now". */
const JUST_NOW_SECONDS = 45;
/** From this many days ago, `ago` shows the date and time instead. */
const AGO_MAX_DAYS = 14;

/** Where each part of an ISO timestamp ("2026-10-01T14:05:09.000Z") starts and ends. */
const ISO_PARTS = { dateEnd: 10, timeStart: 11, hourEnd: 13, minuteEnd: 16, secondEnd: 19 } as const;
/** A `datetime-local` value without seconds ("2026-10-01T14:05") has this many characters. */
const MINUTE_INPUT_LENGTH = 16;
/** Month, day, hour, minute and second are two digits in a `datetime-local` value. */
const DATE_PART_DIGITS = 2;

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;
const BYTES_PER_GB = BYTES_PER_MB * BYTES_PER_KB;
const GB_FRACTION_DIGITS = 2;

/** Multipliers for the string hashes that pick a stable colour per avatar and per actor. */
const AVATAR_HASH_MULTIPLIER = 31;
const ACTOR_HASH_MULTIPLIER = 33;

/** A timestamp in the viewer's locale ("Oct 1 14:05"); the year shows when it isn't this year. */
export function fmtTime(iso: string | null | undefined, opts: { seconds?: boolean; date?: boolean } = {}): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const date = d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
  const time = d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: opts.seconds ? "2-digit" : undefined,
  });
  return opts.date === false ? time : `${date} ${time}`;
}

/** A timestamp in UTC to the given precision ("day", "hour", "minute" or "second"): "2026-10-01 14:05Z". */
export function fmtUtc(iso: string | null | undefined, precision = "second"): string {
  if (!iso) return "time unknown";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const s = d.toISOString();
  const day = s.slice(0, ISO_PARTS.dateEnd);
  if (precision === "day") return day;
  if (precision === "hour") return `${day} ${s.slice(ISO_PARTS.timeStart, ISO_PARTS.hourEnd)}:00Z`;
  if (precision === "minute") return `${day} ${s.slice(ISO_PARTS.timeStart, ISO_PARTS.minuteEnd)}Z`;
  return `${day} ${s.slice(ISO_PARTS.timeStart, ISO_PARTS.secondEnd)}Z`;
}

/**
 * How long ago a timestamp was ("5m ago", "3d ago"); the date and time from two weeks back. A time less than
 * 45 s ahead (a fast clock) is "just now"; one further ahead shows its date and time too.
 */
export function ago(iso: string | null | undefined): string {
  if (!iso) return "—";
  const s = (Date.now() - new Date(iso).getTime()) / MS_PER_SECOND;
  if (s <= -JUST_NOW_SECONDS) return fmtTime(iso);
  if (s < JUST_NOW_SECONDS) return "just now";
  if (s < SECONDS_PER_HOUR) return `${Math.round(s / SECONDS_PER_MINUTE)}m ago`;
  if (s < SECONDS_PER_DAY) return `${Math.round(s / SECONDS_PER_HOUR)}h ago`;
  if (s < SECONDS_PER_DAY * AGO_MAX_DAYS) return `${Math.round(s / SECONDS_PER_DAY)}d ago`;
  return fmtTime(iso);
}

/** Time since the start of an incident, from seconds: "T+2d 3h", "T+3h 5m" or "T+5m 9s". */
export function elapsed(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "";
  const d = Math.floor(seconds / SECONDS_PER_DAY);
  const h = Math.floor((seconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  const m = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  if (d) return `T+${d}d ${h}h`;
  if (h) return `T+${h}h ${m}m`;
  return `T+${m}m ${Math.floor(seconds % SECONDS_PER_MINUTE)}s`;
}

/** A size in bytes, in binary units: "512 B", "1.5 KB", "2.25 GB". */
export function bytes(n: number): string {
  if (n < BYTES_PER_KB) return `${n} B`;
  if (n < BYTES_PER_MB) return `${(n / BYTES_PER_KB).toFixed(1)} KB`;
  if (n < BYTES_PER_GB) return `${(n / BYTES_PER_MB).toFixed(1)} MB`;
  return `${(n / BYTES_PER_GB).toFixed(GB_FRACTION_DIGITS)} GB`;
}

/** Up to two initials for an avatar ("Ada Lovelace" → "AL"); "?" without a name. */
export function initials(name: string | null | undefined): string {
  const trimmed = name?.trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase();
}

/** A stable colour per person, from their id. */
export function avatarColor(id: string | null | undefined): string {
  if (!id) return AVATAR_NEUTRAL;
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * AVATAR_HASH_MULTIPLIER + id.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length] ?? AVATAR_NEUTRAL;
}

export const EVENT_KIND_LABEL: Record<string, string> = {
  delivery: "Delivery",
  connection: "Connection",
  execution: "Execution",
  auth: "Authentication",
  persistence: "Persistence",
  credential: "Credential access",
  movement: "Lateral movement",
  discovery: "Discovery",
  exfil: "Exfiltration",
  containment: "Containment",
  other: "Other",
};

export const TACTIC_LABEL: Record<string, string> = {
  reconnaissance: "Reconnaissance",
  "resource-development": "Resource development",
  "initial-access": "Initial access",
  execution: "Execution",
  persistence: "Persistence",
  "privilege-escalation": "Privilege escalation",
  "defense-evasion": "Defense evasion",
  "credential-access": "Credential access",
  discovery: "Discovery",
  "lateral-movement": "Lateral movement",
  collection: "Collection",
  "command-and-control": "Command and control",
  exfiltration: "Exfiltration",
  impact: "Impact",
};

/** An ATT&CK tactic's display name ("initial-access" → "Initial access"); "—" without one. */
export function tacticLabel(t: string | null | undefined): string {
  return t ? TACTIC_LABEL[t] || t : "—";
}

export const ATTRIBUTION_LABEL: Record<string, string> = {
  unknown: "Unattributed",
  suspected: "Suspected",
  likely: "Likely",
  confirmed: "Confirmed",
};

export const IOC_LABEL: Record<string, string> = {
  unassessed: "Not assessed",
  candidate: "IOC candidate",
  yes: "IOC",
  no: "Not an IOC",
};

export const EVIDENCE_TYPE_LABEL: Record<string, string> = {
  log: "Log",
  screenshot: "Screenshot",
  pcap: "PCAP",
  edr: "EDR",
  email: "Email",
  siem_query: "SIEM query",
  file: "File",
  note: "Note",
};

/** A stable colour per threat actor (TTP lines, badges); the default actor is grey. */
export function actorColor(id: string | null | undefined, isDefault?: boolean): string {
  if (!id || isDefault) return ACTOR_NEUTRAL;
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * ACTOR_HASH_MULTIPLIER + id.charCodeAt(i)) >>> 0;
  return ACTOR_PALETTE[h % ACTOR_PALETTE.length] ?? ACTOR_NEUTRAL;
}

/** A noun with its article: "a bulletin", "an advisory" ("an" before a vowel, for the organization's labels). */
export function withArticle(noun: string): string {
  return `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
}

/** A count with its noun: "1 card", "3 cards"; `many` for irregular plurals. */
export function plural(n: number, one: string, many?: string): string {
  return `${n} ${n === 1 ? one : many || one + "s"}`;
}

/** A timestamp as a `datetime-local` input value in UTC ("2026-10-01T14:05:09"); "" without one. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number): string => String(n).padStart(DATE_PART_DIGITS, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** A `datetime-local` input value, read as UTC, as an ISO timestamp; null when the input is empty. */
export function fromUtcInput(v: string): string | null {
  if (!v) return null;
  const s = v.length === MINUTE_INPUT_LENGTH ? `${v}:00` : v;
  return `${s}Z`;
}

/** The last instant of a UTC day ("2026-10-01" → "2026-10-01T23:59:59.999999Z"), for an inclusive "to" date:
 * an event in the day's last second still falls inside it. */
export function endOfUtcDay(day: string): string {
  return `${day}T23:59:59.999999Z`;
}
