// Test helpers for the whole board page: the recorded board's routes, variants of the board
// (closed, merged, read-only), a card like the recorded ones, and a render of the page at its URL.
import { act, screen } from "@testing-library/react";
import { useNavigate, type NavigateFunction } from "react-router-dom";
import { vi } from "vitest";
import { mockApi, renderPage } from "../../../test/render";
import { InvestigationPage } from "../InvestigationPage";
import { closedPerms, me, recordedBoard } from "../boardTestKit";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import events from "../../../test/fixtures/api/investigation-events.json";
import ttpRows from "../../../test/fixtures/api/investigation-ttp-reports.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import hypotheses from "../../../test/fixtures/api/investigation-hypotheses.json";
import boardPlan from "../../../test/fixtures/api/investigation-plan.json";
import planList from "../../../test/fixtures/api/workspace-plan-list.json";
import actionRequests from "../../../test/fixtures/api/investigation-action-requests.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import obsIndex from "../../../test/fixtures/api/workspace-observable-index.json";
import type { BoardHeader, Card, Investigation, Permissions } from "@shared/types";

export const inv = recordedBoard.investigation;
export const recordedCards = cards as unknown as Card[];
export const BOARD_PATH = "/w/:wsId/i/:invId";
export const BOARD_URL = `/w/${inv.workspace_id}/i/${inv.id}`;

/** The recorded board with some of its investigation, permissions and other fields changed. */
export function boardWith(
  o: { investigation?: Partial<Investigation>; permissions?: Partial<Permissions> } & Partial<
    Omit<BoardHeader, "investigation" | "permissions">
  > = {},
): BoardHeader {
  const { investigation, permissions, ...rest } = o;
  return {
    ...recordedBoard,
    ...rest,
    investigation: { ...inv, ...investigation },
    permissions: { ...recordedBoard.permissions, ...permissions },
  };
}

/** The recorded board, closed: read-only content, a lead may reopen it. */
export function closedBoard(): BoardHeader {
  return boardWith({
    investigation: { raw_status: "closed", status: { code: "closed", label: "Closed", stage: null } },
    permissions: closedPerms(),
  });
}

/** The recorded board, consolidated into `intoId`: nothing can be written on it. */
export function mergedBoard(intoId: string): BoardHeader {
  return boardWith({
    investigation: {
      raw_status: "merged",
      merged_into_id: intoId,
      status: { code: "merged", label: "Consolidated", stage: null },
    },
    permissions: { ...closedPerms(), can_reopen: false, can_close: false, can_merge: false, can_legal_hold: false },
  });
}

/** The recorded board as an outsider with read access sees it (not the team, not the Intel cell). */
export function readOnlyBoard(): BoardHeader {
  return boardWith({
    permissions: {
      team: false,
      lead: false,
      intel: false,
      can_link: false,
      can_post: false,
      can_edit: false,
      can_report_ttp: false,
      can_raise_action: false,
      can_close: false,
      can_merge: false,
      can_tombstone: false,
      can_legal_hold: false,
    },
  });
}

/** A note like the recorded ones, with changes. */
export function card(o: Partial<Card>): Card {
  const base = recordedCards.find((c) => c.kind === "note");
  if (!base) throw new Error("The recorded board has no note");
  return {
    ...base,
    chips: [],
    pinned: false,
    reply_to_id: null,
    ttp_report_id: null,
    event_id: null,
    evidence: null,
    locked_by: null,
    locked_by_name: null,
    meta: {},
    ...o,
  };
}

/** Every GET the board page makes, answered from the recorded samples; `extra` adds or replaces routes. */
export function boardRoutes(
  o: { board?: unknown; cards?: unknown; extra?: Record<string, unknown> } = {},
): Record<string, unknown> {
  return {
    "GET /investigations/:id": o.board ?? recordedBoard,
    "GET /investigations/:id/cards": o.cards ?? cards,
    "POST /investigations/:id/presence": [],
    "GET /investigations/:id/events": events,
    "GET /investigations/:id/ttp-reports": ttpRows,
    "GET /investigations/:id/observables": observables,
    "GET /investigations/:id/evidence": evidence,
    "GET /investigations/:id/hypotheses": hypotheses,
    "GET /investigations/:id/plan": boardPlan,
    "GET /workspaces/:ws/plan/list": planList,
    "GET /investigations/:id/assistance-requests": [],
    "GET /investigations/:id/action-requests": actionRequests,
    "GET /investigations/:id/remediations": [],
    "GET /workspaces/:ws/systems": systems,
    "GET /workspaces/:ws/observables/index": obsIndex,
    "GET /workspaces/:ws/cop/lookup": [],
    ...o.extra,
  };
}

/** Mock the API with the board's routes (see `boardRoutes`). */
export function mockBoard(o: Parameters<typeof boardRoutes>[0] = {}): ReturnType<typeof mockApi> {
  return mockApi(boardRoutes(o));
}

/** Render the board page at `url` (the recorded board's by default), as the recorded investigator. */
export function openBoard(url = BOARD_URL): ReturnType<typeof renderPage> {
  return renderPage(<InvestigationPage />, { me, path: BOARD_PATH, url });
}

/** Moves the page's router, as a link, a hop or the Back button would (set by `openBoardToMove`). */
const router: { go: NavigateFunction | null } = { go: null };

function RouterHandle(): null {
  router.go = useNavigate();
  return null;
}

/** Render the board page at `url`, under a router `moveTo` can move to another board or report. */
export function openBoardToMove(url = BOARD_URL): ReturnType<typeof renderPage> {
  return renderPage(
    <>
      <RouterHandle />
      <InvestigationPage />
    </>,
    { me, path: BOARD_PATH, url },
  );
}

/** Go to `url` (another board, or this one with another `?ttp=`) without leaving the page. */
export function moveTo(url: string): void {
  act(() => {
    void router.go?.(url);
  });
}

/** The board's title, once the board has loaded. */
export function boardLoaded(title = inv.title): Promise<HTMLElement> {
  return screen.findByRole("heading", { level: 1, name: title });
}

/** The size every element gets in `giveLayout`, in pixels. */
const LAYOUT_PX = 900;

/** jsdom has no layout: give elements a size so the virtualized stream renders its cards. Call it
 * in `beforeEach`. */
export function giveLayout(): void {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(LAYOUT_PX);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(LAYOUT_PX);
}

/** A card's element in the stream. */
export function cardEl(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-card-id="${id}"]`);
  if (!el) throw new Error(`No card ${id} in the stream`);
  return el;
}
