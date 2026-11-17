// Global teardown: merge the accessibility violations every crawl test saved (e2e/a11y.ts) into one
// report, grouped by rule, with the element, impact, pages, users, browsers and themes of each. It writes
// e2e-results/a11y-report.json and e2e-results/a11y-report.md, and prints a summary. It never fails the
// run: the crawl tests do that, for serious and critical violations not on the allowlist.
import fs from "node:fs";
import path from "node:path";
import type { FullConfig } from "@playwright/test";
import { BLOCKING, RESULTS_DIR, loadKnown, type A11yViolation, type KnownViolation } from "./a11y";

const IMPACT_ORDER = ["critical", "serious", "moderate", "minor", "unknown"];
const MAX_PAGES = 4;

interface Element {
  target: string;
  html: string;
  detail: string;
  known: KnownViolation | null;
  pages: string[];
  users: string[];
  browsers: string[];
  themes: string[];
}

interface RuleGroup {
  rule: string;
  impact: string;
  help: string;
  helpUrl: string;
  blocking: number;
  elements: Element[];
}

const uniq = (xs: string[]): string[] => [...new Set(xs)].sort();

function readAll(dir: string): A11yViolation[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as A11yViolation[]);
}

function group(violations: A11yViolation[]): RuleGroup[] {
  const rules = new Map<string, A11yViolation[]>();
  for (const v of violations) rules.set(v.rule, [...(rules.get(v.rule) ?? []), v]);
  return [...rules.values()]
    .map((vs) => {
      const first = vs[0]!;
      const byTarget = new Map<string, A11yViolation[]>();
      for (const v of vs) byTarget.set(v.target, [...(byTarget.get(v.target) ?? []), v]);
      const elements = [...byTarget.values()].map((ts) => ({
        target: ts[0]!.target,
        html: ts[0]!.html,
        detail: ts[0]!.detail,
        known: ts[0]!.known,
        pages: uniq(ts.map((t) => t.page)),
        users: uniq(ts.map((t) => t.user)),
        browsers: uniq(ts.map((t) => t.browser)),
        themes: uniq(ts.map((t) => t.theme)),
      }));
      const impact = IMPACT_ORDER.find((i) => vs.some((v) => v.impact === i)) ?? "unknown";
      const blocking = vs.filter((v) => BLOCKING.has(v.impact) && v.known === null).length;
      return { rule: first.rule, impact, help: first.help, helpUrl: first.helpUrl, blocking, elements };
    })
    .sort((a, b) => IMPACT_ORDER.indexOf(a.impact) - IMPACT_ORDER.indexOf(b.impact) || a.rule.localeCompare(b.rule));
}

function elementLines(e: Element): string[] {
  const more = e.pages.length > MAX_PAGES ? ` and ${e.pages.length - MAX_PAGES} more` : "";
  return [
    `- \`${e.target}\`${e.known ? ` (known: ${e.known.reason})` : ""}`,
    `  - pages: ${e.pages.slice(0, MAX_PAGES).join(", ")}${more}`,
    `  - users: ${e.users.join(", ")}; browsers: ${e.browsers.join(", ")}; themes: ${e.themes.join(", ")}`,
    `  - \`${e.html.replace(/`/g, "'")}\``,
    ...(e.detail ? [`  - ${e.detail}`] : []),
  ];
}

function markdown(groups: RuleGroup[], unused: KnownViolation[]): string {
  const out = ["# Accessibility report (WCAG 2.1 A and AA, axe-core)", ""];
  if (!groups.length) out.push("No violations.", "");
  for (const g of groups) {
    out.push(`## ${g.rule} (${g.impact}): ${g.help}`, "", g.helpUrl, "");
    if (g.blocking) out.push(`**${g.blocking} blocking** (serious or critical, not on the allowlist).`, "");
    out.push(...g.elements.flatMap(elementLines), "");
  }
  if (unused.length) {
    out.push("## Allowlist entries nothing matched (remove them)", "");
    for (const k of unused) out.push(`- ${k.rule} \`${k.selector}\`${k.detail ? ` (${k.detail})` : ""}: ${k.reason}`);
    out.push("");
  }
  return out.join("\n");
}

export default function a11yReport(config: FullConfig): void {
  const outputDir = config.projects[0]?.outputDir;
  if (!outputDir) return;
  const violations = readAll(path.join(outputDir, RESULTS_DIR));
  if (!violations.length && !fs.existsSync(path.join(outputDir, RESULTS_DIR))) return; // the crawl did not run
  const groups = group(violations);
  const used = new Set(violations.map((v) => JSON.stringify(v.known)));
  const unused = loadKnown().filter((k) => !used.has(JSON.stringify(k)));
  fs.writeFileSync(path.join(outputDir, "a11y-report.json"), JSON.stringify({ groups, unused }, null, 1));
  fs.writeFileSync(path.join(outputDir, "a11y-report.md"), markdown(groups, unused));
  const lines = groups.map(
    (g) => `  ${g.rule} (${g.impact}): ${g.elements.length} element(s)${g.blocking ? `, ${g.blocking} blocking` : ""}`,
  );
  const blockingCount = groups.reduce((n, g) => n + g.blocking, 0);
  process.stdout.write(
    [
      `Accessibility: ${groups.length} rule(s) violated, ${blockingCount} blocking`,
      ...lines,
      `  report: ${path.join(outputDir, "a11y-report.md")}`,
      "",
    ].join("\n"),
  );
}
