// A story's people at their screens: each step starts where it says, and its clicks are done there. Reading the result
// for a check goes through the API, so a check says what BlueMeld holds, not what happens to be on screen.
import type { Page } from "@playwright/test";
import { settle } from "../fixtures";
import type { People, Person } from "./people";
import type { Step } from "./story";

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

/** A link to another board, as this board lists it. */
export interface BoardLink {
  relation: string;
  direction: "in" | "out";
  other: { number: number | null };
}

/** What a board holds, for a check. */
export interface Board {
  id: string;
  number: number;
  title: string;
  status: string;
  observables: Observable[];
  events: BoardEvent[];
  evidence: { id: string; evidence_type: string; caption: string }[];
  hypotheses: { text: string }[];
  links: BoardLink[];
  cards: { kind: string; body: string }[];
}

/** How long someone watching is given to read a screen before it goes on. */
const BEAT_MS = 1400;

export class Hands {
  constructor(
    private readonly people: People,
    /** Someone is watching: a click that asks for it waits a moment first. */
    private readonly watched: boolean,
  ) {}

  person(who: string): Promise<Person> {
    return this.people.get(who);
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
    const [head, observables, events, evidence, hypotheses, cards] = await Promise.all([
      get<{ investigation: { title: string; status: { code: string } }; links: BoardLink[] }>(at),
      get<Observable[]>(`${at}/observables`),
      get<BoardEvent[]>(`${at}/events`),
      get<Board["evidence"]>(`${at}/evidence`),
      get<{ text: string }[]>(`${at}/hypotheses`),
      get<Board["cards"]>(`${at}/cards`),
    ]);
    const { title, status } = head.investigation;
    return {
      id,
      number,
      title,
      status: status.code,
      observables,
      events,
      evidence,
      hypotheses,
      links: head.links,
      cards,
    };
  }

  /** Put the step's person where it starts: on its board, or at the team's investigations. */
  async arrive({ who, board }: Pick<Step, "who" | "board">): Promise<Page> {
    const { page, watcher } = await this.person(who);
    const space = `/app/w/${await this.workspace(who)}`;
    const id = board === undefined ? undefined : await this.boardId(who, board);
    if (board !== undefined && !id) throw new Error(`${who}'s team has no board #${board} yet`);
    const at = id ? `${space}/i/${id}` : space;
    if (new URL(page.url()).pathname !== at) await page.goto(at);
    await settle(page, watcher);
    return page;
  }

  /** Do the step: everything its instructions say, in their order. */
  async perform(step: Pick<Step, "who" | "board" | "clicks">): Promise<void> {
    const page = await this.arrive(step);
    const { watcher } = await this.person(step.who);
    for (const click of step.clicks) {
      if (click.pause && this.watched) await page.waitForTimeout(BEAT_MS);
      await click.do(page);
      if (click.opens) await settle(page, watcher);
    }
  }
}
