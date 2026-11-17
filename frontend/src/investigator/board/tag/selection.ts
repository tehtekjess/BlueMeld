// Turning a text selection (in a card, or in a textarea) into a tag menu request.
import type { Card } from "@shared/types";
import type { TagRect, TagRequest } from "../ctx";

const OPEN_QUOTES = "\"'`";
const CLOSE_TRIM = "\"'`,;";
const PAIRS: Readonly<Record<string, string>> = { "<": ">", "(": ")", "[": "]", "{": "}" };
/** A bracket pair is stripped only when something is inside it: "()" stays. */
const PAIR_CHARS = 2;
/** The text before a selection that the classifier reads (a `key=` prefix, a column label). */
const BEFORE_CHARS = 40;
/** Longer selections are passages, not values to tag. */
const MAX_SELECTION_CHARS = 2000;
/** A column name is a short label; a longer first line is data, not a header. */
const MAX_HEADER_CHARS = 40;
/** Delimiters of a pasted table (TSV, CSV, pipes), most specific first. */
const TABLE_DELIMITERS = ["\t", ",", "|"] as const;
const TABLE_KINDS: ReadonlySet<string> = new Set(["excerpt", "query"]);
const DATE_RE = /\d{4}-\d{2}-\d{2}/;
const SPACE_RE = /\s/;

const isSpace = (ch: string): boolean => SPACE_RE.test(ch);
/** Whether `ch` is one of `chars`; never for "" (past either end of the text). */
const oneOf =
  (chars: string) =>
  (ch: string): boolean =>
    ch !== "" && chars.includes(ch);
const isOpenQuote = oneOf(OPEN_QUOTES);
const isCloseTrim = oneOf(CLOSE_TRIM);

/** The first position from `start` (up to `end`) whose character fails `test`. */
function skipFront(text: string, start: number, end: number, test: (ch: string) => boolean): number {
  let s = start;
  while (s < end && test(text.charAt(s))) s++;
  return s;
}

/** The last end from `end` (down to `start`) whose preceding character fails `test`. */
function skipBack(text: string, start: number, end: number, test: (ch: string) => boolean): number {
  let e = end;
  while (e > start && test(text.charAt(e - 1))) e--;
  return e;
}

/** The span without one wrapping bracket pair, when it has one around something. */
function unwrapPair(text: string, s: number, e: number): [number, number] {
  const close = PAIRS[text.charAt(s)];
  const wrapped = e - s > PAIR_CHARS && close !== undefined && close === text.charAt(e - 1);
  return wrapped ? [s + 1, e - 1] : [s, e];
}

/** Shrink a span past whitespace, quotes, trailing commas, and one wrapping bracket pair. */
export function trimSpan(text: string, start: number, end: number): [number, number] {
  const s1 = skipFront(text, start, end, isSpace);
  const e1 = skipBack(text, s1, end, isSpace);
  const s2 = skipFront(text, s1, e1, isOpenQuote);
  const e2 = skipBack(text, s2, e1, isCloseTrim);
  return unwrapPair(text, s2, e2);
}

/** The text just before `pos` (a few dozen characters), which the classifier reads. */
export function textBefore(text: string, pos: number): string {
  return text.slice(Math.max(0, pos - BEFORE_CHARS), pos);
}

/** The first line of `body` when `pos` lies below it. */
function firstLineAbove(body: string, pos: number): string | undefined {
  const nl = body.indexOf("\n");
  return nl < 0 || pos <= nl ? undefined : body.slice(0, nl);
}

/** In a pasted table (CSV, TSV, pipes), the column name above a position: "src_ip" helps the
 * classifier the same way a `key=` prefix does. */
function columnHeader(card: Card, pos: number): string | undefined {
  if (!TABLE_KINDS.has(card.kind)) return undefined;
  const head = firstLineAbove(card.body, pos);
  if (!head) return undefined;
  const delim = TABLE_DELIMITERS.find((d) => head.includes(d));
  if (!delim || DATE_RE.test(head)) return undefined;
  const lineStart = card.body.lastIndexOf("\n", pos - 1) + 1;
  const col = card.body.slice(lineStart, pos).split(delim).length - 1;
  const name = head.split(delim)[col]?.trim();
  return name && name.length < MAX_HEADER_CHARS ? name : undefined;
}

function toRect(r: DOMRect): TagRect {
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}

/** The page's selection, when there is one. */
function selectionRange(): Range | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  return sel.getRangeAt(0);
}

/** The element the selection lies in. */
function rangeElement(range: Range): Element | null {
  const node = range.commonAncestorContainer;
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

/** The selection as a span of a card's body, when it lies in the text of one card. */
function cardSelection(cards: Map<string, Card>, el: Element, range: Range, rect: TagRect): TagRequest | null {
  const textEl = el.closest(".card-text, .card-pre");
  const cardEl = el.closest<HTMLElement>("[data-card-id]");
  const card = cardEl ? cards.get(cardEl.dataset.cardId ?? "") : undefined;
  if (!textEl || !card) return null;
  const raw = range.toString();
  const pre = document.createRange();
  pre.selectNodeContents(textEl);
  pre.setEnd(range.startContainer, range.startOffset);
  const start0 = pre.toString().length;
  const end0 = start0 + raw.length;
  if (card.body.slice(start0, end0) !== raw) return null;
  const [s, e] = trimSpan(card.body, start0, end0);
  if (e <= s) return null;
  return {
    text: card.body.slice(s, e),
    rect,
    cardId: card.id,
    start: s,
    end: e,
    before: textBefore(card.body, s),
    header: columnHeader(card, s),
  };
}

/** The page selection as a tag request; with the card span when it lies in a card body. */
export function fromWindowSelection(cards: Map<string, Card>, within?: Element | null): TagRequest | null {
  const range = selectionRange();
  if (!range) return null;
  const raw = range.toString();
  if (!raw.trim() || raw.length > MAX_SELECTION_CHARS) return null;
  const el = rangeElement(range);
  if (!el || (within && !within.contains(el))) return null;
  if (el.closest("input, textarea")) return null;
  const rect = toRect(range.getBoundingClientRect());
  const inCard = cardSelection(cards, el, range, rect);
  if (inCard) return inCard;
  const [s, e] = trimSpan(raw, 0, raw.length);
  return e > s ? { text: raw.slice(s, e), rect } : null;
}

/** The selection in a text field, or the word around the caret when nothing is selected. */
function fieldSpan(v: string, selStart: number, selEnd: number): [number, number] {
  if (selStart !== selEnd) return [selStart, selEnd];
  const isWord = (ch: string): boolean => !SPACE_RE.test(ch);
  let s = selStart;
  while (s > 0 && isWord(v.charAt(s - 1))) s--;
  return [s, skipFront(v, selEnd, v.length, isWord)];
}

/** The selection in a textarea or input (or the word at the caret) as a tag request. */
export function fromField(el: HTMLTextAreaElement | HTMLInputElement): TagRequest | null {
  const v = el.value;
  const selStart = el.selectionStart ?? 0;
  const selEnd = el.selectionEnd ?? selStart;
  const [s, e] = trimSpan(v, ...fieldSpan(v, selStart, selEnd));
  if (e <= s) return null;
  return {
    text: v.slice(s, e),
    rect: caretRect(el, s),
    before: textBefore(v, s),
    restore: { el, start: selStart, end: selEnd },
  };
}

const MIRROR_PROPS = [
  "boxSizing",
  "width",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "fontStyle",
  "fontVariant",
  "fontWeight",
  "fontSize",
  "lineHeight",
  "fontFamily",
  "textAlign",
  "textTransform",
  "textIndent",
  "letterSpacing",
  "wordSpacing",
  "tabSize",
] as const;

/** Caret geometry, in CSS pixels. */
const CARET = Object.freeze({
  /** The line height when the field's computed one is not a number ("normal"). */
  defaultLineHeight: 18,
  /** The caret's rect stays this far inside the field's right edge. */
  rightInset: 4,
});

/** A hidden copy of the field's text up to `pos`, styled like the field, with the character at
 * `pos` in a span to measure. */
function mirrorOf(
  el: HTMLTextAreaElement | HTMLInputElement,
  cs: CSSStyleDeclaration,
  pos: number,
): { div: HTMLDivElement; span: HTMLSpanElement } {
  const box = el.getBoundingClientRect();
  const div = document.createElement("div");
  for (const p of MIRROR_PROPS) div.style[p] = cs[p];
  div.style.position = "fixed";
  div.style.visibility = "hidden";
  div.style.left = `${box.left}px`;
  div.style.top = `${box.top}px`;
  div.style.overflow = "hidden";
  div.style.whiteSpace = el.tagName === "TEXTAREA" ? "pre-wrap" : "pre";
  div.style.overflowWrap = "break-word";
  div.textContent = el.value.slice(0, pos);
  const span = document.createElement("span");
  const ch = el.value[pos];
  span.textContent = ch && ch !== "\n" ? ch : ".";
  div.appendChild(span);
  return { div, span };
}

/** Screen position of a character in a text field (a hidden mirror element measures it). */
export function caretRect(el: HTMLTextAreaElement | HTMLInputElement, pos: number): TagRect {
  const box = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const { div, span } = mirrorOf(el, cs, pos);
  document.body.appendChild(div);
  const r = span.getClientRects()[0] ?? span.getBoundingClientRect();
  document.body.removeChild(div);
  const parsed = parseFloat(cs.lineHeight);
  const lh = Number.isNaN(parsed) || parsed === 0 ? CARET.defaultLineHeight : parsed;
  const top = Math.min(Math.max(r.top - el.scrollTop, box.top), box.bottom - lh);
  const left = Math.min(Math.max(r.left - el.scrollLeft, box.left), box.right - CARET.rightInset);
  return { left, right: left, top, bottom: top + lh };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const MAX_HOUR = 23;
const MAX_MINUTE = 59;
/** A fraction of a second is kept to the millisecond. */
const MS_DIGITS = 3;
const EPOCH_SECONDS_RE = /^\d{10}$/;
const EPOCH_MS_RE = /^\d{13}$/;
// ISO 8601 and RFC 3339, as the backend's extractor reads them (boards/timestamps.py): "-" or "/" in the date,
// "T" or a space before the time, a "." or "," fraction, and an offset that may give the hours alone ("+05").
const ISO_RE =
  /^(\d{4})[-/](\d{2})[-/](\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(Z|UTC|[+-]\d{2}(?::?\d{2})?)?$/i;
const OFFSET_RE = /^([+-])(\d{2}):?(\d{2})?$/;
const UTC_ZONE_RE = /^(?:Z|UTC)$/i;
const SYSLOG_RE = /^([A-Za-z]{3})\s{1,2}(\d{1,2})\s(\d{2}):(\d{2}):(\d{2})$/;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** A zone a time the browser parses may name (`GMT`, `+0200`, `PST`); one that names none is read as UTC. */
const NAMED_ZONE_RE = /\b(?:Z|UTC|UT|GMT|[ECMP][SD]T)\b|[+-]\d{2}:?\d{2}\b/i;

/** A parser for one timestamp format: the ISO string, null when the text is that format but not
 * a valid time, or undefined when it is not that format. */
type TimeParser = (t: string) => string | null | undefined;

/** A wall-clock time, field by field (month 1-12). */
interface Clock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

function isoOrNull(d: Date): string | null {
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/** The instant of a wall-clock time read as UTC, in ms; null when the calendar has no such time (Feb 30, 24:00),
 * which `Date` would otherwise roll over into the next month or day. */
function utcInstant(c: Clock): number | null {
  const d = new Date(0);
  d.setUTCFullYear(c.year, c.month - 1, c.day);
  d.setUTCHours(c.hour, c.minute, c.second, c.ms);
  const sameDay = d.getUTCFullYear() === c.year && d.getUTCMonth() === c.month - 1 && d.getUTCDate() === c.day;
  const sameTime = d.getUTCHours() === c.hour && d.getUTCMinutes() === c.minute && d.getUTCSeconds() === c.second;
  return sameDay && sameTime ? d.getTime() : null;
}

/** An ISO zone in minutes east of UTC: 0 for none, `Z` or `UTC`; null for an offset no clock has (`+24:00`). */
function offsetMinutes(zone: string | undefined): number | null {
  if (!zone || UTC_ZONE_RE.test(zone)) return 0;
  const [, sign, hh = "", mm = "0"] = OFFSET_RE.exec(zone) ?? [];
  const hours = Number(hh);
  const minutes = Number(mm);
  if (hours > MAX_HOUR || minutes > MAX_MINUTE) return null;
  return (sign === "-" ? -1 : 1) * (hours * MINUTES_PER_HOUR + minutes);
}

/** The milliseconds of a fraction of a second's digits ("25" → 250). */
const fractionMs = (digits: string | undefined): number =>
  digits ? Number(digits.slice(0, MS_DIGITS).padEnd(MS_DIGITS, "0")) : 0;

const fromEpoch: TimeParser = (t) => {
  if (EPOCH_SECONDS_RE.test(t)) return new Date(Number(t) * MS_PER_SECOND).toISOString();
  if (EPOCH_MS_RE.test(t)) return new Date(Number(t)).toISOString();
  return undefined;
};

const fromIso: TimeParser = (t) => {
  const m = ISO_RE.exec(t);
  if (!m) return undefined;
  const [, year, month, day, hour, minute, second, fraction, zone] = m;
  const at = utcInstant({
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second ?? 0),
    ms: fractionMs(fraction),
  });
  const offset = offsetMinutes(zone);
  return at === null || offset === null ? null : new Date(at - offset * MS_PER_MINUTE).toISOString();
};

/** "Mar  4 08:14:05": syslog has no year, so it is this year (UTC). */
const fromSyslog: TimeParser = (t) => {
  const m = SYSLOG_RE.exec(t);
  if (!m) return undefined;
  const month = MONTHS.indexOf(m[1]?.toLowerCase() ?? "");
  if (month < 0) return null;
  const year = new Date().getUTCFullYear();
  const [, , day, hour, minute, second] = m.map(Number);
  const at = utcInstant({
    year,
    month: month + 1,
    day: day ?? 0,
    hour: hour ?? 0,
    minute: minute ?? 0,
    second: second ?? 0,
    ms: 0,
  });
  return at === null ? null : new Date(at).toISOString();
};

const fromDateOnly: TimeParser = (t) => {
  const m = DATE_ONLY_RE.exec(t);
  if (!m) return undefined;
  const [, year = 0, month = 0, day = 0] = m.map(Number);
  const at = utcInstant({ year, month, day, hour: 0, minute: 0, second: 0, ms: 0 });
  return at === null ? null : new Date(at).toISOString();
};

/** Anything else the browser can parse ("March 14, 2026 08:14:05"); a time that names no zone is UTC, as
 * everywhere else, not the browser's local time. */
function fromBrowser(t: string): string | null {
  return isoOrNull(new Date(NAMED_ZONE_RE.test(t) ? t : `${t} GMT`));
}

const TIME_PARSERS: readonly TimeParser[] = [fromEpoch, fromIso, fromSyslog, fromDateOnly];

/** A selected timestamp as an ISO string (UTC unless it says otherwise), or null. */
export function parseTimestamp(text: string): string | null {
  const t = text.trim().replace(/^\[|\]$/g, "");
  for (const parse of TIME_PARSERS) {
    const iso = parse(t);
    if (iso !== undefined) return iso;
  }
  return fromBrowser(t);
}
