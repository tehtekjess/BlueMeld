// One run of the click-through: ask where to start, stand the story up, work through what comes before with nobody
// watching, then take the steps one at a time with the person.
import { chromium, type Browser } from "@playwright/test";
import type { Control, Head, Mode, View } from "./control";
import { Hands } from "./hands";
import { People, type Bounds } from "./people";
import type { Record } from "./record";
import { allSteps, found, type Chapter, type Found, type Step, type Story } from "./story";

export interface Run {
  story: Story;
  baseURL: string;
  control: Control;
  record: Record;
  /** The browser BlueMeld's windows open in, and where they go; no bounds when there is no screen. */
  browser: Browser;
  bounds?: Bounds;
}

interface Place {
  chapter: Chapter;
  step: Step;
}

/** How a step came out, before anyone judges it. */
interface Outcome {
  /** Playwright did it, not the person. */
  did: boolean;
  found: Found[];
  trouble: string;
}

const firstLine = (e: unknown): string => (e instanceof Error ? (e.message.split("\n")[0] ?? "") : String(e));

/** Where a step stands in its chapter, for the control window's head. */
function head({ chapter, step }: Place): Head {
  const n = chapter.steps.indexOf(step) + 1;
  return {
    title: chapter.title,
    sub: `Step ${n} of ${chapter.steps.length} · ${step.id}`,
    share: n / chapter.steps.length,
  };
}

/** Ask where to start and how; undefined when the person closes the window instead. */
async function askStart({ story, control, record }: Run): Promise<{ first: string; mode: Mode } | undefined> {
  const next = record.next();
  const chapters = story.chapters.map((c) => {
    const verdicts = c.steps.flatMap((s) => record.get(s.id)?.verdict ?? []);
    const problems = verdicts.filter((v) => v === "problem").length;
    return { id: c.id, title: c.title, minutes: c.minutes, total: c.steps.length, judged: verdicts.length, problems };
  });
  const view: View = { kind: "start", story: story.title, chapters };
  const answer = await control.ask(next ? { ...view, next: { id: next.id, goal: next.goal } } : view);
  if (answer.do !== "start") return undefined;
  const step = answer.from === "next" ? next : story.chapters.find((c) => c.id === answer.from)?.steps[0];
  if (!step) throw new Error(`There is no step to start at for "${answer.from}"`);
  return { first: step.id, mode: answer.mode };
}

/** The steps as the person takes them. */
class Walk {
  private readonly hands: Hands;

  constructor(
    private readonly run: Run,
    private readonly people: People,
    private readonly mode: Mode,
  ) {
    this.hands = new Hands(people, run.story, !!run.bounds);
  }

  /** Take one step; false when the person stops. */
  async take(place: Place, last: boolean): Promise<boolean> {
    const outcome = this.mode === "watch" ? await this.doIt(place) : await this.handOver(place);
    if (!outcome) return false;
    const { step } = place;
    const { page } = await this.hands.person(step.who);
    const shot = this.run.record.shot(step.id);
    await page.screenshot({ path: shot.file });
    const { did, ...shown } = outcome;
    const view: View = {
      kind: "result",
      ...head(place),
      who: this.introduce(step),
      goal: step.goal,
      look: step.look,
      last,
      ...shown,
    };
    const answer = await this.run.control.ask(did ? { ...view, did: step.does } : view);
    if (answer.do !== "judge") return false;
    this.run.record.save({
      ...shown,
      step: step.id,
      mode: this.mode,
      verdict: answer.verdict,
      note: answer.note?.trim() ?? "",
      helped: did && this.mode === "try",
      page: new URL(page.url()).pathname,
      shot: shot.name,
      at: new Date().toISOString(),
    });
    return true;
  }

  /** "Mina Sorensen · Investigator, Corporate IT, new to the team". */
  private introduce(step: Step): string {
    const who = this.run.story.cast[step.who];
    return who ? `${who.name} · ${who.role}` : step.who;
  }

  /** Hand the goal and the evidence over, and check whenever the person asks; undefined when they stop. */
  private async handOver(place: Place): Promise<Outcome | undefined> {
    const { step } = place;
    await this.hands.person(step.who);
    const evidence = (step.evidence ?? []).map((file) => {
      const { source, search, text } = this.hands.evidence(file);
      return { name: file.replace(/^.*\//, ""), source, search, text };
    });
    let view: View = {
      kind: "goal",
      ...head(place),
      who: `You are ${this.introduce(step)}`,
      goal: step.goal,
      evidence,
    };
    for (;;) {
      const answer = await this.run.control.ask(view);
      if (answer.do === "show") return this.doIt(place);
      if (answer.do !== "check") return undefined;
      const results = await this.check(step);
      if (results.every((f) => f.ok)) return { did: false, found: results, trouble: this.reported() };
      view = { ...view, found: results };
    }
  }

  /** Do the step and check it. A step that can't be done is shown, not thrown: that is a finding too. */
  private async doIt(place: Place): Promise<Outcome> {
    const { step } = place;
    await this.run.control.show({ kind: "busy", ...head(place), doing: step.does });
    const failed = await step.do(this.hands).then(
      () => "",
      (e: unknown) => `This step could not be done: ${firstLine(e)}`,
    );
    return { did: true, found: await this.check(step), trouble: [failed, this.reported()].filter(Boolean).join("\n") };
  }

  private check(step: Step): Promise<Found[]> {
    return step.check(this.hands).catch((e: unknown) => [found("The result could be read", false, firstLine(e))]);
  }

  /** What BlueMeld's own pages reported since last asked: errors, failed requests, stuck spinners. */
  private reported(): string {
    const problems = this.people.all().flatMap((p) => p.watcher.problems.splice(0));
    return problems.map((p) => `BlueMeld reported a ${p.kind}: ${p.detail}`).join("\n");
  }
}

/** Work through every step before the first one with nobody watching, so the person starts where the story is. */
async function catchUp(run: Run, before: readonly Place[]): Promise<void> {
  if (!before.length) return;
  const browser = await chromium.launch();
  const people = new People(browser, run.baseURL, run.story);
  const hands = new Hands(people, run.story, false);
  try {
    for (const [i, { step }] of before.entries()) {
      const at = {
        title: "Getting ready",
        sub: `${i + 1} of ${before.length} · ${step.id}`,
        share: (i + 1) / before.length,
      };
      await run.control.show({
        kind: "busy",
        ...at,
        doing: "Working through the steps before, so this starts where the story is.",
      });
      await step.do(hands);
    }
  } finally {
    await people.close();
    await browser.close();
  }
}

/** Say how it went, until the person closes it. */
async function sumUp({ story, control, record }: Run): Promise<void> {
  const judged = record.entries().map((e) => e.judged);
  const count = (v: string): number => judged.filter((j) => j.verdict === v).length;
  const problems = judged.filter((j) => j.verdict === "problem").map((j) => `${j.step}: ${j.note || "(no note)"}`);
  const at = { title: "That's it for now", sub: story.title, share: 1 };
  await control.ask({
    kind: "end",
    ...at,
    right: count("right"),
    skipped: count("skipped"),
    problems,
    saved: record.findings,
  });
}

/** The whole run, from the start screen to the summary. */
export async function clickThrough(run: Run): Promise<void> {
  const start = await askStart(run);
  if (!start) return;
  await run.control.show({
    kind: "busy",
    title: "Getting ready",
    sub: run.story.title,
    doing: "Setting the organization up.",
  });
  await run.story.setUp(run.baseURL);
  const places = allSteps(run.story);
  const first = places.findIndex((p) => p.step.id === start.first);
  await catchUp(run, places.slice(0, first));
  const people = new People(run.browser, run.baseURL, run.story, run.bounds);
  const walk = new Walk(run, people, start.mode);
  for (const place of places.slice(first)) if (!(await walk.take(place, place === places.at(-1)))) break;
  await sumUp(run);
  await people.close();
}
