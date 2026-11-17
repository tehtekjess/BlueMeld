// Test helpers for the Gold bundle: the recorded Gold user, tasks, question and board, and the
// variants the demo does not have (a task still to do, the question asked on the recorded board).
import { HTTP_STATUS } from "@shared/api";
import { makeMe, nth, reply } from "../test/render";
import meGold from "../test/fixtures/api/me-gold.json";
import tasksAll from "../test/fixtures/api/gold-tasks-all.json";
import assistanceAll from "../test/fixtures/api/gold-assistance-all.json";
import boardSample from "../test/fixtures/api/investigation.json";
import cardsSample from "../test/fixtures/api/investigation-cards.json";
import eventsSample from "../test/fixtures/api/investigation-events.json";
import type { ActionRequest, AssistanceRequest, BoardHeader, Card, Me, TimelineEvent } from "@shared/types";

/** Gus, the demo's Gold cell member (the organization calls Gold "Gold cell"). */
export const gold = meGold as unknown as Me;

/** A network engineer: an executor group, no Gold role, no workspace. */
export const executor = makeMe({
  org_roles: [],
  roles: [],
  workspaces: [],
  executor_groups: ["netops"],
  apps: ["gold"],
  org: gold.org,
});

export const broken = reply(HTTP_STATUS.serverError, { detail: "Internal Server Error" });

/** A load that never settles, so the page stays on its loading state. */
export const pending = (): Promise<never> => new Promise<never>(() => undefined);

/** The recorded tasks: both executed, the second with a scope Management narrowed. */
export const recordedTasks = tasksAll as unknown as ActionRequest[];
export const blocked = nth(recordedTasks, 0);
export const contained = nth(recordedTasks, 1);

/** A task still to do: the recorded firewall block before anyone carried it out. */
export function todoTask(o: Partial<ActionRequest> = {}): ActionRequest {
  return {
    ...blocked,
    status: "approved",
    executed_at: null,
    executed_by_name: null,
    outcome: null,
    containment_event_id: null,
    ...o,
  };
}

/** The recorded board (investigation #1), its cards and its timeline. */
export const board = boardSample as unknown as BoardHeader;
export const cards = cardsSample as unknown as Card[];
export const events = eventsSample as unknown as TimelineEvent[];

/** The recorded open question (asked on another board, so its card is not in `cards`). */
export const question = nth(assistanceAll as unknown as AssistanceRequest[], 0);

/** The card the question asks about: the board's first hypothesis. */
export const contextCard = nth(
  cards.filter((c) => c.kind === "hypothesis"),
  0,
);

/** The question's card, posted the way the server posts it: a note replying to the card it asks about. */
export const questionCard: Card = {
  ...contextCard,
  id: `${contextCard.id}_question`,
  kind: "note",
  author_name: question.requested_by_name,
  body: question.question,
  chips: [],
  reply_to_id: contextCard.id,
  tags: ["ask-gold"],
  meta: { type: "assistance", platform: question.platform, assistance_request_id: question.id },
};

/** Gold's answer under the question. */
export const goldReply: Card = {
  ...contextCard,
  id: `${questionCard.id}_reply`,
  kind: "gold",
  author_role: "gold",
  author_name: gold.user.name,
  body: "In Falcon open Investigate, then Process Explorer, and search for upd.exe over the last 24 hours.",
  chips: [],
  reply_to_id: questionCard.id,
};

/** The recorded question as if asked on the recorded board (in the same team), about `contextCard`. */
export const onBoard: AssistanceRequest = {
  ...question,
  investigation: {
    id: board.investigation.id,
    number: board.investigation.number,
    title: board.investigation.title,
    workspace_id: board.investigation.workspace_id,
  },
  card_id: questionCard.id,
};

/** The recorded board with the question and Gold's reply on it. */
export const threadCards: Card[] = [...cards, questionCard, goldReply];
