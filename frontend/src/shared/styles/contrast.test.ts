// The theme's contrast (docs/style/css.md §6): every pair of tokens that puts text on a background meets
// WCAG AA, 4.5:1, in the light theme and in the dark theme, and so do white initials on the identity
// palettes. The tokens are read from base.css itself, so a new value that falls short fails here.
import { describe, expect, it } from "vitest";
import { AVATAR_NEUTRAL, AVATAR_PALETTE, TEAM_PALETTE } from "../palettes";
import baseCss from "./base.css?raw";

/** WCAG 2.1 AA for body text. */
const AA_TEXT = 4.5;
const HEX_DIGITS = 16;
const CHANNEL_MAX = 255;
// the sRGB transfer function (WCAG 2.1 relative luminance)
const SRGB_LINEAR_LIMIT = 0.03928;
const SRGB_LINEAR_SLOPE = 12.92;
const SRGB_OFFSET = 0.055;
const SRGB_GAMMA = 2.4;
const LUMA = [0.2126, 0.7152, 0.0722] as const;
const FLARE = 0.05;

type Theme = Readonly<Record<string, string>>;

/** The declarations inside the block that starts at `selector` (the first `{` after it, to its match). */
function block(css: string, selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) throw new Error(`base.css has no ${selector}`);
  const open = css.indexOf("{", at) + 1;
  let depth = 1;
  let i = open;
  for (; depth > 0; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") depth--;
  }
  return css.slice(open, i - 1);
}

/** The block's colour tokens written as hex (#rgb or #rrggbb), by name without the dashes. */
function hexTokens(declarations: string): Theme {
  const out: Record<string, string> = {};
  for (const m of declarations.matchAll(/--([\w-]+):\s*(#[0-9a-f]{3}|#[0-9a-f]{6})\s*;/gi)) {
    const [, name = "", hex = ""] = m;
    out[name] = hex.toLowerCase();
  }
  return out;
}

const light = hexTokens(block(baseCss, ":root {"));
const darkInMedia = hexTokens(block(baseCss, ':root:not([data-theme="light"])'));
const darkByChoice = hexTokens(block(baseCss, ':root[data-theme="dark"]'));
const THEMES: Readonly<Record<"light" | "dark", Theme>> = { light, dark: { ...light, ...darkByChoice } };

function channels(hex: string): number[] {
  const h = hex.slice(1);
  const full = h.length === 3 ? h.replace(/./g, "$&$&") : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), HEX_DIGITS) / CHANNEL_MAX);
}

function luminance(hex: string): number {
  const lin = channels(hex).map((c) =>
    c <= SRGB_LINEAR_LIMIT ? c / SRGB_LINEAR_SLOPE : ((c + SRGB_OFFSET) / (1 + SRGB_OFFSET)) ** SRGB_GAMMA,
  );
  return lin.reduce((sum, c, i) => sum + c * (LUMA[i] ?? 0), 0);
}

/** The WCAG contrast ratio of two colours. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + FLARE) / ((lo ?? 0) + FLARE);
}

const SURFACES = ["bg", "surface", "surface-2", "surface-3"];
const TINTS = [
  "accent-soft",
  "ok-soft",
  "warn-soft",
  "danger-soft",
  "info-soft",
  "band-red-soft",
  "band-grey-soft",
  "band-blue-soft",
  "k-intel-soft",
  "k-gold-soft",
  "k-coach-soft",
  "k-system-soft",
  "st-contained-soft",
];
/** Coloured text and the tint it is set on (badges, pills, callouts); each also sits on the plain surfaces. */
const ON_TINT: readonly [string, string][] = [
  ["accent", "accent-soft"],
  ["ok", "ok-soft"],
  ["warn", "warn-soft"],
  ["danger", "danger-soft"],
  ["info", "info-soft"],
  ["k-intel", "k-intel-soft"],
  ["k-gold", "k-gold-soft"],
  ["k-coach", "k-coach-soft"],
  ["k-system", "k-system-soft"],
  ["band-red-text", "band-red-soft"],
  ["band-grey-text", "band-grey-soft"],
  ["band-blue-text", "band-blue-soft"],
  ["st-contained-text", "st-contained-soft"],
];
/** Text on a solid fill: buttons, count badges, the link chart's question badge, toasts, TLP pills. */
const ON_SOLID: readonly [string, string][] = [
  ["accent-text", "accent-solid"],
  ["accent-text", "accent-solid-hover"],
  ["on-solid", "accent-solid"],
  ["on-solid", "accent-solid-hover"],
  ["on-solid", "danger-solid"],
  ["lc-badge-text", "warn"],
  ["lc-badge-text", "ok"],
  ["bg", "text"],
  ["tlp-clear", "tlp-pill"],
  ["tlp-green", "tlp-pill"],
  ["tlp-amber", "tlp-pill"],
  ["tlp-red", "tlp-pill"],
];

/** Every text-on-background pair the stylesheets use. */
const PAIRS: readonly [string, string][] = [
  ...["text", "text-2", "muted", "faint"].flatMap((fg) =>
    [...SURFACES, ...TINTS].map((bg): [string, string] => [fg, bg]),
  ),
  ...ON_TINT.flatMap(([fg, tint]) => ["bg", "surface", "surface-2", tint].map((bg): [string, string] => [fg, bg])),
  ...ON_SOLID,
];

/** The pairs under 4.5:1 in a theme, as "fg on bg: ratio"; a token missing from the theme is listed too. */
function shortfalls(theme: Theme): string[] {
  return PAIRS.flatMap(([fg, bg]) => {
    const f = theme[fg];
    const b = theme[bg];
    if (!f || !b) return [`${fg} on ${bg}: no such token`];
    const ratio = contrast(f, b);
    return ratio < AA_TEXT ? [`${fg} on ${bg}: ${ratio.toFixed(2)}`] : [];
  });
}

describe("theme contrast", () => {
  it("measures contrast as WCAG does", () => {
    expect(contrast("#000", "#fff")).toBeCloseTo(21);
    expect(contrast("#fff", "#fff")).toBe(1);
    expect(contrast("#767676", "#fff")).toBeCloseTo(4.54, 2);
  });

  it("defines the dark theme the same way in both places", () => {
    expect(darkInMedia).toEqual(darkByChoice);
  });

  it.each(["light", "dark"] as const)(
    "sets all text at 4.5:1 or more in the %s theme (regression: --faint, --muted, the band, ok, warn and contained text fell short)",
    (name) => {
      expect(shortfalls(THEMES[name])).toEqual([]);
    },
  );

  it("draws white initials at 4.5:1 or more on every avatar and team colour (regression: 5 avatar colours fell short)", () => {
    const short = [...AVATAR_PALETTE, AVATAR_NEUTRAL, ...TEAM_PALETTE].filter(
      (c) => contrast(c, light["on-solid"] ?? "") < AA_TEXT,
    );

    expect(short).toEqual([]);
  });
});
