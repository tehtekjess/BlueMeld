// Accessibility checks for the crawl: axe-core with the WCAG 2.1 A and AA rules on every page it visits, in
// the light theme, and its colour rules again in the dark one (the app follows the system's colour scheme).
// A serious or critical violation fails the crawl unless e2e/a11y-known.json lists it (see KnownViolation).
// Every violation of any impact is saved under e2e-results/a11y/, and e2e/a11y-report.ts merges them into
// one report when the run ends.
// The callback passed to page.evaluate runs in the browser, so it needs the DOM types.
/// <reference lib="dom" />
import fs from "node:fs";
import path from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import type { Page, TestInfo } from "@playwright/test";
import type { NodeResult, Result } from "axe-core";

/** The WCAG 2.1 level A and AA rules (axe tags). */
export const WCAG_21_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
/** Impacts that fail the crawl. */
export const BLOCKING = new Set(["serious", "critical"]);
/** Where each crawl test saves its violations, under the project's output folder. */
export const RESULTS_DIR = "a11y";
/** The themes each page is checked in. */
export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
/** The rules whose result depends on the theme's colours: in the dark theme only these run again. */
export const COLOUR_RULES = ["color-contrast", "link-in-text-block"];
const KNOWN_FILE = path.join(import.meta.dirname, "a11y-known.json");
const HTML_CHARS = 200;
const DETAIL_CHARS = 300;

/**
 * A reviewed, known violation of `rule`, allowed for `reason`: on an element that matches `selector` or sits
 * inside one that does (the component at fault), and, when `detail` is given, only if axe's description of the
 * failure contains it (for a contrast failure, a colour such as "foreground color: #8d96a3").
 */
export interface KnownViolation {
  rule: string;
  selector: string;
  detail?: string;
  reason: string;
}

/** One element violating one rule on one page. */
export interface A11yViolation {
  rule: string;
  impact: string;
  help: string;
  helpUrl: string;
  target: string;
  html: string;
  /** What axe says is wrong, e.g. the colours and ratio for a contrast failure. */
  detail: string;
  page: string;
  user: string;
  browser: string;
  theme: Theme;
  /** The allowlist entry that covers the violation, or null. */
  known: KnownViolation | null;
}

function isKnown(x: unknown): x is KnownViolation {
  if (typeof x !== "object" || x === null) return false;
  const k = x as Record<string, unknown>;
  const strings = ["rule", "selector", "reason"].every((f) => typeof k[f] === "string" && k[f]);
  return strings && (k.detail === undefined || typeof k.detail === "string");
}

/** The allowlist (e2e/a11y-known.json). A malformed entry is an error, so a typo can't hide a violation. */
export function loadKnown(file = KNOWN_FILE): KnownViolation[] {
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as { known?: unknown };
  const entries = Array.isArray(data.known) ? (data.known as unknown[]) : [];
  const bad = entries.filter((e) => !isKnown(e));
  if (bad.length) throw new Error(`${file}: each entry needs a rule, a selector and a reason: ${JSON.stringify(bad)}`);
  return entries as KnownViolation[];
}

/** An axe target as one string: frames and shadow roots are joined with " >>> ". */
function targetText(node: NodeResult): string {
  return node.target.map((t) => (Array.isArray(t) ? t.join(" >>> ") : t)).join(" >>> ");
}

/** For each target, the index of the first selector its element (or an ancestor) matches, or -1. */
async function matchIndexes(page: Page, checks: { target: string; selectors: string[] }[]): Promise<number[]> {
  if (!checks.some((c) => c.selectors.length)) return checks.map(() => -1);
  return page.evaluate(
    (all) =>
      all.map(({ target, selectors }) => {
        const matches = (sel: string): boolean => {
          if (sel === target) return true;
          try {
            return !!document.querySelector(target)?.closest(sel);
          } catch {
            return false; // a frame or shadow-root target, or an invalid selector: only an exact match counts
          }
        };
        return selectors.findIndex(matches);
      }),
    checks,
  );
}

/** Run axe on the page as it stands (every WCAG 2.1 AA rule, or only `rules`), and return every violation,
 * marked known or not. */
export async function scan(
  page: Page,
  where: { user: string; browser: string; theme: Theme },
  known: KnownViolation[],
  rules?: readonly string[],
): Promise<A11yViolation[]> {
  // Only violations are read, so axe skips the details of passes and incomplete checks (much faster).
  // options() replaces the run options, so it goes before withTags(). Legacy mode runs axe in the page
  // itself; the default opens a blank page for every scan (to merge iframe results; the app has none),
  // which costs seconds per page in Firefox and WebKit.
  const builder = new AxeBuilder({ page }).options({ resultTypes: ["violations"] });
  const scoped = rules ? builder.withRules([...rules]) : builder.withTags(WCAG_21_AA);
  const results = await scoped.setLegacyMode(true).analyze();
  const url = new URL(page.url());
  const found = results.violations.flatMap((v: Result) =>
    v.nodes.map((n) => ({
      rule: v.id,
      impact: n.impact ?? v.impact ?? "unknown",
      help: v.help,
      helpUrl: v.helpUrl,
      target: targetText(n),
      html: n.html.slice(0, HTML_CHARS),
      detail: (n.failureSummary ?? "")
        .replace(/\s+/g, " ")
        .replace(/^Fix (any|all) of the following: /, "")
        .slice(0, DETAIL_CHARS),
      page: url.pathname + url.search,
      ...where,
    })),
  );
  const candidates = found.map((v) =>
    known.filter((k) => k.rule === v.rule && (k.detail === undefined || v.detail.includes(k.detail))),
  );
  const hits = await matchIndexes(
    page,
    found.map((v, i) => ({ target: v.target, selectors: candidates[i]!.map((k) => k.selector) })),
  );
  return found.map((v, i) => ({ ...v, known: candidates[i]![hits[i]!] ?? null }));
}

/** Switch the page's colour scheme, and wait for the colour transitions it starts and any animation still running
 * (a dialog fading in) to finish, so axe reads the settled colours and not ones part-way. An endless animation, such
 * as a spinner's, never finishes, so it is not waited for. */
async function switchTheme(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => a)),
    ),
  );
}

/** Run axe on the page in each of `themes` (every rule in the first, the colour rules in the others), and
 * leave it in the light theme. */
export async function scanThemes(
  page: Page,
  where: { user: string; browser: string },
  known: KnownViolation[],
  themes: readonly Theme[] = THEMES,
): Promise<A11yViolation[]> {
  const found: A11yViolation[] = [];
  try {
    for (const [i, theme] of themes.entries()) {
      await switchTheme(page, theme);
      found.push(...(await scan(page, { ...where, theme }, known, i === 0 ? undefined : COLOUR_RULES)));
    }
  } finally {
    await switchTheme(page, "light");
  }
  return found;
}

/** Save a test's violations for the end-of-run report (e2e/a11y-report.ts). */
export function save(info: TestInfo, name: string, violations: A11yViolation[]): void {
  const dir = path.join(info.project.outputDir, RESULTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${info.project.name}-${name}.json`), JSON.stringify(violations, null, 1));
}

/** The violations that fail the crawl: serious or critical, and not on the allowlist. */
export function blocking(violations: A11yViolation[]): A11yViolation[] {
  return violations.filter((v) => BLOCKING.has(v.impact) && v.known === null);
}

/** One line per rule and element, with the pages it was seen on, for a failure message. */
export function summarize(violations: A11yViolation[]): string {
  const byKey = new Map<string, A11yViolation[]>();
  for (const v of violations) byKey.set(`${v.rule}|${v.target}`, [...(byKey.get(`${v.rule}|${v.target}`) ?? []), v]);
  return [...byKey.values()]
    .map((vs) => {
      const v = vs[0]!;
      const pages = [...new Set(vs.map((x) => x.page))];
      const themes = [...new Set(vs.map((x) => x.theme))].join(" and ");
      const more = pages.length > 3 ? ` and ${pages.length - 3} more` : "";
      return `${v.rule} (${v.impact}) ${v.target} on ${pages.slice(0, 3).join(", ")}${more} (${themes} theme)\n    ${v.html}\n    ${v.detail}`;
    })
    .join("\n");
}
