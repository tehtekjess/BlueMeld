// How the classifier reads a selection: the text helpers of backend/bluemeld/observables/taxonomy.py,
// with whitespace as Python reads it. The parity corpus (parity_vectors.json) checks the two agree.

/**
 * Python's whitespace (`str.isspace`, and `\s` in its patterns) as the body of a character class. The
 * server decides what a value is, so the browser reads whitespace as Python does: JavaScript's `\s` and
 * `trim` leave out U+001C–U+001F and U+0085, and add U+FEFF.
 */
export const PY_SPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

const SPACE = new RegExp(`[${PY_SPACE}]`);
const SPACES = new RegExp(`[${PY_SPACE}]+`);
/** Quotes and spaces before a selection; quotes, spaces and separators after it. */
const LEADING = new RegExp(`^[${PY_SPACE}"'\`]+`);
const TRAILING = new RegExp(`[${PY_SPACE}"'\`,;]+$`);
/** A field name just before a selection: `ja3=`, `md5: `, `tls.client.ja3 "`. */
const KEYWORD = new RegExp(`([A-Za-z0-9_.@-]+)[${PY_SPACE}"'=:[\\]]*$`);
/** A part of a pattern: a character class, or one escaped character. */
const PATTERN_PART = /\[(?:\\[\s\S]|[^\]\\])*\]|\\[\s\S]/g;
const ESCAPE = /\\[\s\S]/g;
const SPACE_ESCAPE = "\\s";

/** A taxonomy pattern with its `\s` read as Python reads it (see `PY_SPACE`), inside a class or out. */
export function withPythonSpaces(pattern: string): string {
  return pattern.replace(PATTERN_PART, (part) => {
    if (part === SPACE_ESCAPE) return `[${PY_SPACE}]`;
    if (!part.startsWith("[")) return part;
    return part.replace(ESCAPE, (esc) => (esc === SPACE_ESCAPE ? PY_SPACE : esc));
  });
}

function refangOnce(s: string): string {
  return s
    .replace(/\[\.\]|\(\.\)|\{\.\}/g, ".")
    .replace(/\[@\]|\(@\)/g, "@")
    .split("[://]")
    .join("://")
    .split("[:]")
    .join(":")
    .replace(/^hxxp/i, "http")
    .replace(/^fxp/i, "ftp");
}

/**
 * Undo the usual defanging: "hxxp", "[.]", "(@)", "[://]" and the like. Repeated until nothing changes, so
 * a value defanged twice ("x[[.]]y") comes out plain, and refanging a refanged value changes nothing.
 */
export function refang(s: string): string {
  let out = s;
  let next = refangOnce(out);
  while (next !== out) {
    out = next;
    next = refangOnce(out);
  }
  return out;
}

/**
 * A selection as the classifier reads it: without the quotes and spaces around it or the separators after
 * it, then refanged. A field selected with its comma ('"evil.com",') loses its closing quote too, and a
 * quoted '"hxxp://…"' is refanged. The same rule as `clean_selection` in the backend.
 */
export function cleanSelection(s: string | null | undefined): string {
  return refang((s ?? "").replace(LEADING, "").replace(TRAILING, ""));
}

/** The word just before a selection ("ja3=" → "ja3"), lowercased; it can boost a subtype by keyword. */
export function keywordToken(before: string | null | undefined): string {
  return KEYWORD.exec(before ?? "")?.[1]?.toLowerCase() ?? "";
}

/** The first word of a text, as Python's `str.split()` finds it; "" when there is none. */
export function firstWord(v: string): string {
  return v.split(SPACES).find((word) => word !== "") ?? "";
}

/** A coarse shape of a value ("hex32", "dotted", "url"…), the key for remembered choices. */
export function shape(s: string): string {
  if (/^[0-9A-Fa-f]+$/.test(s)) return `hex${s.length}`;
  if (/^[0-9.]+$/.test(s)) return "digits-dots";
  if (s.includes("://")) return "url";
  if (s.includes("@")) return "at";
  if (s.includes("\\")) return "backslash";
  if (SPACE.test(s)) return "spaced";
  if (s.includes(".")) return "dotted";
  if (s.includes(":")) return "colon";
  return "word";
}
