// What a person does in the story, as Playwright does it: through the screens, by the names on them. Reading the result
// for a check goes through the API, so a check says what BlueMeld holds, not what happens to be on screen.
import type { Locator, Page } from "@playwright/test";
import { settle } from "../fixtures";
import { readEvidence, type Evidence } from "./evidence";
import type { People, Person } from "./people";
import type { Story } from "./story";

interface Observable {
  type: string;
  value: string;
  ioc: string | null;
}

export interface BoardEvent {
  kind: string;
  occurred_at: string | null;
  source: { label: string } | null;
  target: { label: string } | null;
  principal: { value: string } | null;
  evidence_ids: string[];
}

/** What a board holds, for a check. */
export interface Board {
  id: string;
  title: string;
  status: string;
  observables: Observable[];
  events: BoardEvent[];
  evidence: { id: string; evidence_type: string; caption: string }[];
  hypotheses: { text: string }[];
}

export interface Picks {
  /** Values to leave untagged. */
  leave?: readonly string[];
  /** Values that point to the attacker: flagged as IOCs. */
  ioc?: readonly string[];
  /** Keep the events suggested from the text (the default), or untick them all. */
  events?: boolean;
}

export interface NewEvent {
  /** When, in UTC, to the second: `2026-06-15T08:41:19`. */
  at: string;
  kind: string;
  source?: string;
  target: string;
  text: string;
}

/** How long a person is given to see a dialog's step before it goes on. */
const BEAT_MS = 1400;

export class Hands {
  constructor(
    private readonly people: People,
    private readonly story: Story,
    /** Pause between a dialog's steps, for someone watching. */
    private readonly watched: boolean,
  ) {}

  person(who: string): Promise<Person> {
    return this.people.get(who);
  }

  evidence(file: string): Evidence {
    return readEvidence(this.story.folder, file);
  }

  /** The id of the only team the person is on. */
  async workspace(who: string): Promise<string> {
    const me = await (await this.person(who)).get<{ workspaces: { id: string }[] }>("/me");
    const [ws] = me.workspaces;
    if (!ws) throw new Error(`${who} is on no team`);
    return ws.id;
  }

  /** The id of the team's board with this number; undefined when there is none yet. */
  async boardId(who: string, number: number): Promise<string | undefined> {
    const p = await this.person(who);
    const boards = await p.get<{ id: string; number: number }[]>(
      `/workspaces/${await this.workspace(who)}/investigations`,
    );
    return boards.find((b) => b.number === number)?.id;
  }

  /** What the team's board with this number holds; undefined when there is none yet. */
  async board(who: string, number: number): Promise<Board | undefined> {
    const id = await this.boardId(who, number);
    if (!id) return undefined;
    const { get } = await this.person(who);
    const at = `/investigations/${id}`;
    const [head, observables, events, evidence, hypotheses] = await Promise.all([
      get<{ investigation: { title: string; status: { code: string } } }>(at),
      get<Observable[]>(`${at}/observables`),
      get<BoardEvent[]>(`${at}/events`),
      get<Board["evidence"]>(`${at}/evidence`),
      get<{ text: string }[]>(`${at}/hypotheses`),
    ]);
    const { title, status } = head.investigation;
    return { id, title, status: status.code, observables, events, evidence, hypotheses };
  }

  /** Let someone watching see what is on screen. */
  async beat(page: Page): Promise<void> {
    if (this.watched) await page.waitForTimeout(BEAT_MS);
  }

  /** Go to the team's board with this number, if the person isn't on it already. */
  async openBoard(who: string, number: number): Promise<Page> {
    const { page, watcher } = await this.person(who);
    const id = await this.boardId(who, number);
    if (!id) throw new Error(`${who}'s team has no board #${number} yet`);
    if (!page.url().includes(`/i/${id}`)) await page.goto(`/app/w/${await this.workspace(who)}/i/${id}`);
    await settle(page, watcher);
    return page;
  }

  /** Open a tab of the board's side pane, for the person to look at; the mouse moves off it, so no explanation of the
   * tab's word covers what is under it. */
  async show(page: Page, tab: string): Promise<void> {
    const name = new RegExp(`^${tab}`);
    await page.getByLabel("Investigation details").getByRole("tab", { name }).click();
    await page.mouse.move(0, 0);
  }

  /** Add findings: paste the evidence with where it was found, review what BlueMeld reads in it, and save. */
  async addFindings(page: Page, file: string, picks: Picks = {}): Promise<void> {
    const { source, search, text } = this.evidence(file);
    await page.getByLabel("Quick actions").getByRole("button", { name: "Add findings" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^Where did you find this/).selectOption(source);
    await dialog.getByLabel(/^The search or command you ran/).fill(search);
    await dialog.getByLabel(/^What you found/).fill(text);
    await this.beat(page);
    await dialog.getByRole("button", { name: "Review" }).click();
    await this.pick(dialog, picks);
    await this.beat(page);
    const reloaded = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith("/cards"));
    await dialog.getByRole("button", { name: "Save to board" }).click();
    await dialog.waitFor({ state: "hidden" });
    await reloaded; // the board shows what was saved
  }

  /** New event: one fact on the timeline, made by hand, with the newest evidence behind it. */
  async addEvent(page: Page, e: NewEvent): Promise<void> {
    await page.getByLabel("Quick actions").getByRole("button", { name: "Event", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("When (UTC)").fill(e.at);
    await dialog.getByLabel("What happened").selectOption(e.kind);
    if (e.source) await this.pickSystem(dialog, "Where it came from (optional)", e.source);
    await this.pickSystem(dialog, "System, hostname, or IP", e.target);
    await dialog.getByLabel("Analyst description").fill(e.text);
    await dialog.getByRole("group", { name: "Evidence" }).getByRole("checkbox").last().check();
    await this.beat(page);
    await dialog.getByRole("button", { name: "Add event" }).click();
    await dialog.waitFor({ state: "hidden" });
  }

  private async pickSystem(dialog: Locator, placeholder: string, value: string): Promise<void> {
    const box = dialog.getByPlaceholder(placeholder);
    await box.fill(value);
    await dialog.getByRole("option").filter({ hasText: value }).first().click();
  }

  private async pick(dialog: Locator, picks: Picks): Promise<void> {
    const values = dialog.getByRole("region", { name: "Values to tag" });
    await values.waitFor();
    const row = (value: string): Locator =>
      values.getByRole("listitem").filter({ has: dialog.page().getByText(value, { exact: true }) });
    for (const value of picks.leave ?? []) await row(value).getByRole("checkbox").first().uncheck();
    for (const value of picks.ioc ?? []) await row(value).getByRole("switch").check();
    if (picks.events !== false) return;
    for (const box of await dialog.getByRole("region", { name: "Events to make" }).getByRole("checkbox").all())
      await box.uncheck();
  }
}
