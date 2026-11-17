// The coach tour: a guided walk through the coach, test by test, in a browser a person watches. Each test stages a
// board through the API, opens it, types the question into the composer and waits; the person presses Send, the
// tour adds @coach and finishes the card as a person would, waits for the coach's answer, outlines it and waits
// again. It runs against a running stack (TOUR_BASE, default http://localhost:9023) whose demo organization it
// changes while it runs (model policy, coach mode, the model allowance, showing reasons) and restores at the end.
//   npm run tour:coach                      (every test)
//   TOUR_ONLY=3,7-9 npm run tour:coach      (some of them, by number)
import { mkdirSync, writeFileSync } from "node:fs";
import { request, test, type APIRequestContext, type Page } from "@playwright/test";
import { TESTS, type Case, type Stage, type TourTest } from "./cases";
import { panel, spotlight } from "./panel";

const PASSWORD = "bluemeld"; // the demo seed's
const TEAM = "blue-1";
const POLL_MS = 1000;
const OPENING_WAIT_MS = 60_000;
const ANSWER_WAIT_MS = 240_000;
const TYPING_DELAY_MS = 14;
// Where the answers are saved: a folder of the tour's own, which no other Playwright run clears.
const RESULTS = "tour-results";
const MODEL_NAMES: Readonly<Record<string, string>> = {
  "anthropic/claude-haiku-5-5": "Claude Haiku 5.5",
  "anthropic/claude-sonnet-5-5": "Claude Sonnet 5.5",
  "anthropic/claude-opus-5-5": "Claude Opus 5.5",
  "anthropic/claude-haiku-4-5": "Claude Haiku 4.5",
  "anthropic/claude-sonnet-5": "Claude Sonnet 5",
};

type Json = Record<string, unknown>;

/** A signed-in API client: JSON in and out, the CSRF token on writes. */
class Api {
  constructor(
    private readonly http: APIRequestContext,
    private readonly csrf: string,
    readonly me: Json,
  ) {}

  async call<T = Json>(method: string, path: string, data?: unknown): Promise<T> {
    const res = await this.http.fetch(`/v1${path}`, { method, data, headers: { "x-csrf-token": this.csrf } });
    if (!res.ok()) throw new Error(`${method} ${path}: ${res.status()} ${await res.text()}`);
    return (await res.json()) as T;
  }
}

async function signIn(http: APIRequestContext, email: string): Promise<Api> {
  const res = await http.post("/v1/auth/login", { data: { email, password: PASSWORD } });
  if (!res.ok()) throw new Error(`sign-in ${email}: ${res.status()}`);
  const me = (await res.json()) as Json;
  return new Api(http, String(me.csrf_token), me);
}

async function until<T>(read: () => Promise<T | undefined>, ms: number): Promise<T | undefined> {
  const end = Date.now() + ms;
  for (;;) {
    const found = await read();
    if (found !== undefined || Date.now() > end) return found;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

// ---- staging a board ---------------------------------------------------------------------------------

interface Staging {
  api: Api;
  inv: string;
  evidence: Map<string, string>;
  events: Map<string, string>;
}

const path = (s: Staging, rest: string): string => `/investigations/${s.inv}${rest}`;
const endpoint = ([type, value]: [string, string]): Json => ({ type, value });
const refs = (names: string[] | undefined, known: Map<string, string>): string[] =>
  (names ?? []).map((n) => known.get(n) ?? "");

async function addEvidence(s: Staging, stage: { excerpt: string; caption: string; ref: string }): Promise<void> {
  const card = await s.api.call("POST", path(s, "/cards"), { body: stage.excerpt, kind: "excerpt" });
  const ev = await s.api.call("POST", `/cards/${String(card.id)}/promote-evidence`, { caption: stage.caption });
  s.evidence.set(stage.ref, String(ev.id));
}

async function addEvent(s: Staging, stage: Extract<Stage, { event: string }>): Promise<void> {
  const body: Json = {
    kind: stage.kind,
    description_analyst: stage.event,
    evidence_ids: refs(stage.evidence, s.evidence),
  };
  if (stage.at) body.occurred_at = stage.at;
  if (stage.from) body.source = endpoint(stage.from);
  if (stage.to) body.target = endpoint(stage.to);
  if (stage.who) body.principal = { type: "user", value: stage.who };
  const ev = await s.api.call("POST", path(s, "/events"), body);
  if (stage.ref) s.events.set(stage.ref, String(ev.id));
}

async function addStage(s: Staging, stage: Stage): Promise<void> {
  if ("note" in stage) await s.api.call("POST", path(s, "/cards"), { body: stage.note, kind: "note" });
  else if ("excerpt" in stage) await addEvidence(s, stage);
  else if ("tag" in stage)
    await s.api.call("POST", path(s, "/observables"), {
      type: stage.tag,
      value: stage.value,
      evidence_ids: refs(stage.evidence ? [stage.evidence] : [], s.evidence),
    });
  else if ("event" in stage) await addEvent(s, stage);
  else if ("check" in stage)
    await s.api.call("POST", path(s, "/checks"), {
      what: stage.check,
      platform: stage.platform,
      data_source: stage.source,
      outcome: "could_not_check",
      reason: stage.reason,
      reason_text: stage.why ?? "",
    });
  else
    await s.api.call("POST", path(s, "/ttp-reports"), {
      attack_id: stage.ttp,
      event_ids: refs(stage.events, s.events),
    });
}

/** Build the case's board as its team would; its id once the coach's opening questions are on it. */
async function stage(api: Api, wsId: string, c: Case): Promise<string> {
  const made = await api.call("POST", `/workspaces/${wsId}/investigations`, {
    title: c.title,
    hypothesis: c.hypothesis ?? null,
    summary: c.summary ?? "",
  });
  const s: Staging = { api, inv: String((made.investigation as Json).id), evidence: new Map(), events: new Map() };
  for (const st of c.stages) await addStage(s, st);
  await until(async () => ((await coachCards(api, s.inv)).length ? true : undefined), OPENING_WAIT_MS);
  return s.inv;
}

async function cards(api: Api, inv: string): Promise<Json[]> {
  return api.call<Json[]>("GET", `/investigations/${inv}/cards`);
}

async function coachCards(api: Api, inv: string): Promise<Json[]> {
  return (await cards(api, inv)).filter((c) => c.kind === "coach");
}

// ---- the organization ----------------------------------------------------------------------------------

/** The coach settings the tour changes, as they were, to put back. */
async function coachSettings(admin: Api): Promise<Json> {
  const org = await admin.call("GET", "/admin/organization");
  const settings = org.settings as Json;
  return {
    model_policy: org.model_policy,
    coach_mode: org.coach_mode,
    settings: {
      coach_model_per_hour: settings.coach_model_per_hour ?? null,
      coach_model_per_day: settings.coach_model_per_day ?? null,
      coach_show_reasons: settings.coach_show_reasons ?? null,
    },
  };
}

async function setCoach(admin: Api, model: boolean, level: string): Promise<void> {
  await admin.call("PUT", "/admin/organization", {
    model_policy: model ? "cloud" : "off",
    coach_mode: level,
    settings: { coach_model_per_hour: 0, coach_model_per_day: 0, coach_show_reasons: true },
  });
}

// ---- one test ----------------------------------------------------------------------------------------

interface Outcome {
  n: number;
  part: string;
  title: string;
  level: string;
  answeredBy: string;
  question: string;
  answer: string;
  status: string;
  seconds: number;
  reasons: string[];
  hits: number;
}

interface Tour {
  page: Page;
  team: Api;
  admin: Api;
  wsId: string;
}

function chips(t: TourTest): string[] {
  const level = t.level.charAt(0).toUpperCase() + t.level.slice(1);
  return [`${level} mode`, t.model ? "Model answers" : "Question bank, no model"];
}

async function typeQuestion(tour: Tour, t: TourTest, n: number, question: string): Promise<void> {
  const box = tour.page.getByPlaceholder(/Type a note/);
  await box.click();
  await box.pressSequentially(question, { delay: TYPING_DELAY_MS });
  await panel(tour.page, {
    step: `Test ${n} of ${TESTS.length}`,
    part: t.part,
    title: t.case.title,
    chips: chips(t),
    rows: [
      ["On the board", t.case.staged],
      ["The question", question],
      ["Look for", t.look],
      ["Next", "Send adds @coach in front and presses Enter, as a person would."],
    ],
    button: "Send it to the coach ▸",
  });
  await box.press("Control+Home");
  await box.pressSequentially("@coach ", { delay: TYPING_DELAY_MS });
  await box.press("Enter");
}

/** The coach's answer to the question card, and how it went (the exchange log). */
async function answerTo(tour: Tour, inv: string, question: string): Promise<{ card?: Json; log?: Json }> {
  const asked = await until(
    async () => (await cards(tour.team, inv)).find((c) => c.body === `@coach ${question}`),
    ANSWER_WAIT_MS,
  );
  if (!asked) return {};
  const card = await until(
    async () => (await coachCards(tour.team, inv)).find((c) => c.reply_to_id === asked.id),
    ANSWER_WAIT_MS,
  );
  const runs = await tour.admin.call<Json[]>("GET", "/admin/agent-log?agent=coach&limit=30");
  const log = runs.find((r) => r.investigation_id === inv && r.trigger === "on_demand" && r.status !== "queued");
  return { card, log };
}

function answeredBy(log: Json | undefined): string {
  const model = typeof log?.model === "string" ? log.model : "";
  if (log?.status === "offline" || !model) return "the question bank";
  return MODEL_NAMES[model] ?? model;
}

/** What one test came to, for the panel and the saved report. */
function outcomeOf(
  asked: { t: TourTest; n: number; question: string },
  seconds: number,
  answer: { card?: Json; log?: Json },
): Outcome {
  const { card, log } = answer;
  const { t, n, question } = asked;
  return {
    n,
    part: t.part,
    title: t.case.title,
    level: t.level,
    answeredBy: answeredBy(log),
    question,
    answer: card ? String(card.body) : "(no answer within 4 minutes)",
    status: typeof log?.status === "string" ? log.status : "none",
    seconds,
    reasons: Array.isArray(log?.reasons) ? log.reasons.map(String) : [],
    hits: Array.isArray(log?.guard_hits) ? log.guard_hits.length : 0,
  };
}

async function runTest(tour: Tour, t: TourTest, n: number, last: boolean): Promise<Outcome> {
  const question = t.question ?? t.case.question;
  const head = { step: `Test ${n} of ${TESTS.length}`, part: t.part, title: t.case.title, chips: chips(t) };
  await panel(tour.page, { ...head, rows: [["Setting up", `Staging the board: ${t.case.staged}`]] });
  await setCoach(tour.admin, false, t.level); // the opening questions come from the bank, at no cost
  const inv = await stage(tour.team, tour.wsId, t.case);
  await setCoach(tour.admin, t.model, t.level);
  await tour.page.goto(`/app/w/${tour.wsId}/i/${inv}`);
  await tour.page.getByPlaceholder(/Type a note/).waitFor();
  await panel(tour.page, {
    ...head,
    rows: [
      ["On the board", t.case.staged],
      ["Typing", question],
    ],
  });
  await typeQuestion(tour, t, n, question);
  const started = Date.now();
  await panel(tour.page, {
    ...head,
    rows: [
      ["The question", question],
      ["Waiting", "The coach is answering…"],
    ],
  });
  const answer = await answerTo(tour, inv, question);
  const outcome = outcomeOf({ t, n, question }, Math.round((Date.now() - started) / 1000), answer);
  if (answer.card) await spotlight(tour.page, String(answer.card.id));
  await panel(tour.page, {
    ...head,
    rows: [
      ["The question", question],
      [
        "Answered by",
        `${outcome.answeredBy}, in ${outcome.seconds} s (run ${outcome.status}, ${outcome.hits} guard hits)`,
      ],
      ["Look for", t.look],
    ],
    button: last ? "Finish the tour ▸" : "Next test ▸",
  });
  return outcome;
}

// ---- the tour ----------------------------------------------------------------------------------------

/** The tests to run: TOUR_ONLY ("3,7-9") picks some by number; every test otherwise. */
function chosen(): number[] {
  const only = process.env.TOUR_ONLY?.trim();
  if (!only) return TESTS.map((_, i) => i + 1);
  return only.split(",").flatMap((part) => {
    const [from = 0, to = from] = part.split("-").map(Number);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  });
}

/** Save the answers so far (after each test, so stopping early keeps them). */
function save(outcomes: Outcome[]): void {
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(`${RESULTS}/coach-tour.md`, `# Coach tour\n\n${report(outcomes)}`);
  writeFileSync(`${RESULTS}/coach-tour.json`, JSON.stringify(outcomes, null, 2));
}

function report(outcomes: Outcome[]): string {
  return outcomes
    .map(
      (o) =>
        `## Test ${o.n}: ${o.title} (${o.level}, ${o.answeredBy}, ${o.seconds} s, ${o.status})\n\n` +
        `**Question:** ${o.question}\n\n${o.answer}\n` +
        (o.reasons.length ? `\nWhy: ${o.reasons.join("; ")}\n` : ""),
    )
    .join("\n");
}

test("the coach tour", async ({ browser, baseURL }) => {
  test.setTimeout(0);
  const adminHttp = await request.newContext({ baseURL });
  const admin = await signIn(adminHttp, "admin@demo.test");
  const saved = await coachSettings(admin);
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  const team = await signIn(context.request, "alice@demo.test");
  // her own choice of the question bank would answer the model tests from it: a model, until the end
  const source = (await team.call("GET", "/me/coach")).source;
  await team.call("PUT", "/me/coach", { source: "model" });
  const ws = (team.me.workspaces as Json[]).find((w) => w.slug === TEAM);
  const tour: Tour = { page: await context.newPage(), team, admin, wsId: String(ws?.id) };
  const outcomes: Outcome[] = [];
  try {
    await tour.page.goto("/app/");
    await panel(tour.page, {
      step: "Start",
      part: "Four parts: the question bank without a model; one question at three levels; the model at the level that fits each case; trying to break it.",
      title: "The coach, test by test",
      chips: [`${String(chosen().length)} tests`, "Signed in as Alice Hunter"],
      rows: [
        [
          "How it goes",
          "Each test builds a board, opens it and types a question. Press Send to ask the coach, then Next.",
        ],
        ["While it runs", "The demo organization's coach settings change for each test; they are put back at the end."],
      ],
      button: "Start the tour ▸",
    });
    const picked = chosen();
    for (const n of picked) {
      const t = TESTS[n - 1];
      if (t) outcomes.push(await runTest(tour, t, n, n === picked[picked.length - 1]));
      save(outcomes);
    }
  } finally {
    await admin.call("PUT", "/admin/organization", saved);
    await team.call("PUT", "/me/coach", { source });
  }
  await panel(tour.page, {
    step: "Done",
    part: `${String(outcomes.length)} tests run`,
    title: "That's the tour",
    chips: ["Settings put back"],
    rows: [["The answers", `Saved to frontend/${RESULTS}/coach-tour.md.`]],
    button: "Close ▸",
  });
  await context.close();
  await adminHttp.dispose();
});
