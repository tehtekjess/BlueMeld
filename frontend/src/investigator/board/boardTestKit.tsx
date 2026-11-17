// Test helpers for board components: the board context a component expects, built from the
// recorded board (test/fixtures/api/investigation.json), and a render that provides it.
import type { ReactElement } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { vi } from "vitest";
import { renderPage } from "../../test/render";
import board from "../../test/fixtures/api/investigation.json";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import type { BoardHeader, Me, Permissions } from "@shared/types";
import { BoardContext, type BoardApi } from "./ctx";
import { SystemPanelContext, type SystemPanelApi } from "../systems/context";

export const recordedBoard = board as unknown as BoardHeader;
export const me = meInvestigator as unknown as Me;

/** The recorded board as closed: read-only content, a lead may reopen it. */
export function closedPerms(): Permissions {
  return {
    ...recordedBoard.permissions,
    can_post: false,
    can_edit: false,
    can_report_ttp: false,
    can_raise_action: false,
    can_close: false,
    can_reopen: true,
  };
}

/** The recorded lead's board while the incident is archived: the same roles, no right to change anything,
 * and `archived` set (SPEC 2.20). */
export function archivedBoard(): BoardHeader {
  return {
    ...recordedBoard,
    archived: true,
    permissions: {
      ...recordedBoard.permissions,
      can_link: false,
      can_post: false,
      can_edit: false,
      can_report_ttp: false,
      can_reopen: false,
      can_close: false,
      can_merge: false,
      can_raise_action: false,
      can_tombstone: false,
      can_mark_management_visible: false,
      can_legal_hold: false,
    },
  };
}

/** Someone outside the team reading the board (by default the Intel cell): no posting, editing,
 * requests, merging, or tombstoning. `o` overrides single permissions; linking follows the server's rule
 * (the team or the Intel cell) unless `o` sets it. */
export function readerPerms(o: Partial<Permissions> = {}): Permissions {
  const perms = {
    ...closedPerms(),
    team: false,
    lead: false,
    intel: true,
    can_reopen: false,
    can_merge: false,
    can_tombstone: false,
    can_legal_hold: false,
    ...o,
  };
  return { ...perms, can_link: o.can_link ?? (perms.team || perms.intel) };
}

export function boardApi(o: Partial<BoardApi> & { perms?: Permissions } = {}): BoardApi {
  const b = o.board ?? recordedBoard;
  return {
    invId: b.investigation.id,
    wsId: b.investigation.workspace_id,
    board: b,
    perms: o.perms ?? b.permissions,
    labels: b.labels,
    changed: vi.fn(),
    ttpId: null,
    openTtp: vi.fn(),
    openEvent: vi.fn(),
    openTag: vi.fn(),
    focusCard: vi.fn(),
    setTab: vi.fn(),
    reveal: vi.fn(),
    selection: { events: [], cards: [] },
    toggleEvent: vi.fn(),
    toggleCard: vi.fn(),
    clearSelection: vi.fn(),
    reportAsTtp: vi.fn(),
    suggestEvents: vi.fn(),
    adjacency: { hop: vi.fn(), peek: vi.fn(), link: vi.fn(), consolidate: vi.fn() },
    ...o,
  };
}

/** Render a board component inside the board context (and the bundle's providers), signed in as `me`
 * (the recorded investigator by default). Like the page's, `changed` refetches every query. */
export function renderInBoard(
  ui: ReactElement,
  o: Partial<BoardApi> & { perms?: Permissions; me?: Me } = {},
): ReturnType<typeof renderPage> & { ctx: BoardApi } {
  const { me: signedIn = me, ...rest } = o;
  const holder: { client?: QueryClient } = {};
  const ctx = boardApi({ changed: vi.fn(() => holder.client?.invalidateQueries() ?? Promise.resolve()), ...rest });
  const out = renderPage(<BoardContext.Provider value={ctx}>{ui}</BoardContext.Provider>, { me: signedIn });
  holder.client = out.client;
  return { ...out, ctx };
}

/** A system panel (the workspace layout's) that records which system a click opens. */
export function fakePanel(): SystemPanelApi {
  return { open: vi.fn(), close: vi.fn(), create: vi.fn() };
}

/** `ui` inside the system panel `panel`, for rows whose systems open the panel. */
export function withPanel(ui: ReactElement, panel: SystemPanelApi): ReactElement {
  return <SystemPanelContext.Provider value={panel}>{ui}</SystemPanelContext.Provider>;
}
