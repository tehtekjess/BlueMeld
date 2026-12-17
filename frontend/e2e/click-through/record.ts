// What the person said of each step, saved after every answer, so stopping loses nothing: `results.json`, which the next
// run goes on from, and `findings.md`, the problems written up as ux-testing/templates/findings.md asks.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Mode, Verdict } from "./control";
import { allSteps, type Chapter, type Found, type Step, type Story } from "./story";

export interface Judged {
  step: string;
  mode: Mode;
  verdict: Verdict;
  note: string;
  /** Done for the person, in By hand, because they asked for it. */
  helped: boolean;
  found: readonly Found[];
  /** It couldn't be done, or a page reported an error; empty when neither. */
  trouble: string;
  /** The page it was judged on. */
  page: string;
  /** The screenshot, by its path in the results' folder. */
  shot: string;
  at: string;
}

interface Entry {
  chapter: Chapter;
  step: Step;
  judged: Judged;
}

const SHOTS = "shots";

export class Record {
  private readonly judged: Map<string, Judged>;

  /** `folder`: where the results are kept, made when it isn't there. */
  constructor(
    private readonly folder: string,
    private readonly story: Story,
  ) {
    mkdirSync(path.join(folder, SHOTS), { recursive: true });
    const saved = existsSync(this.results) ? (JSON.parse(readFileSync(this.results, "utf8")) as Judged[]) : [];
    this.judged = new Map(saved.map((j) => [j.step, j]));
  }

  /** Where the problems are written up. */
  get findings(): string {
    return path.resolve(this.folder, "findings.md");
  }

  private get results(): string {
    return path.join(this.folder, "results.json");
  }

  get(step: string): Judged | undefined {
    return this.judged.get(step);
  }

  /** The first step nobody has judged; undefined when none has been judged yet, or all have. */
  next(): Step | undefined {
    if (!this.judged.size) return undefined;
    return allSteps(this.story).find(({ step }) => !this.judged.has(step.id))?.step;
  }

  /** A step's screenshot: where to write it, and what `Judged.shot` calls it. */
  shot(step: string): { file: string; name: string } {
    const name = `${SHOTS}/${step}.png`;
    return { file: path.join(this.folder, name), name };
  }

  save(judged: Judged): void {
    this.judged.set(judged.step, judged);
    writeFileSync(this.results, `${JSON.stringify([...this.judged.values()], null, 2)}\n`);
    writeFileSync(this.findings, this.writeUp());
  }

  /** Every step judged so far, in the story's order. */
  entries(): Entry[] {
    return allSteps(this.story).flatMap(({ chapter, step }) => {
      const judged = this.judged.get(step.id);
      return judged ? [{ chapter, step, judged }] : [];
    });
  }

  private writeUp(): string {
    const all = this.entries();
    const problems = all.filter(({ judged }) => judged.verdict === "problem");
    const right = all.filter(({ judged }) => judged.verdict === "right").length;
    const skipped = all.length - right - problems.length;
    return [
      `# Click-through: ${this.story.title}`,
      `${all.length} steps judged: ${right} right, ${problems.length} with a problem, ${skipped} skipped.`,
      ...problems.map((entry, i) => this.finding(entry, i + 1)),
      ...this.notes(all),
      "",
    ].join("\n\n");
  }

  /** What was said of the steps that had no problem: the answers to their questions, and anything else. */
  private notes(all: readonly Entry[]): string[] {
    const said = all.filter(({ judged }) => judged.verdict !== "problem" && judged.note);
    if (!said.length) return [];
    const lines = said.map(({ step, judged }) => `- **${step.id}:** ${step.ask ? `*${step.ask}* ` : ""}${judged.note}`);
    return ["## Notes", lines.join("\n")];
  }

  private finding({ chapter, step, judged: j }: Entry, n: number): string {
    const who = this.story.cast[step.who]?.name ?? step.who;
    const failed = j.found.filter((f) => !f.ok).map((f) => (f.instead ? `${f.says} (instead: ${f.instead})` : f.says));
    const lines: [string, string][] = [
      ["Where", `${chapter.title}, ${step.id}, as ${who}${j.page ? `, at \`${j.page}\`` : ""}`],
      ["How", j.mode === "hand" && !j.helped ? "doing it by hand" : "watching it done"],
      ["Goal", step.goal],
      ["Asked", step.ask ?? ""],
      ["What is wrong", j.note || "(no note)"],
      ...failed.map((f): [string, string] => ["Check failed", f]),
      ["Reported", j.trouble.replaceAll("\n", " ")],
      ["Screenshot", j.shot && `[${step.id}](${j.shot})`],
    ];
    const said = lines.filter(([, text]) => text).map(([label, text]) => `- **${label}:** ${text}`);
    return [
      `## F-${String(n).padStart(2, "0")}: ${step.id}`,
      "",
      ...said,
      "- **Severity (0 to 4):**",
      "- **Proposed fix:**",
    ].join("\n");
  }
}
