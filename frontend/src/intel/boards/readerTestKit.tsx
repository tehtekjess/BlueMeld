// Test helpers for the Intel board reader: the recorded board and its parts, the routes the reader
// reads, a board in another state, and a render of the reader on the recorded board.
import { mockApi, renderPage } from "../../test/render";
import board from "../../test/fixtures/api/investigation.json";
import actionSample from "../../test/fixtures/api/investigation-action-requests.json";
import cardSample from "../../test/fixtures/api/investigation-cards.json";
import eventSample from "../../test/fixtures/api/investigation-events.json";
import evidenceSample from "../../test/fixtures/api/investigation-evidence.json";
import observableSample from "../../test/fixtures/api/investigation-observables.json";
import planSample from "../../test/fixtures/api/investigation-plan.json";
import ttpSample from "../../test/fixtures/api/investigation-ttp-reports.json";
import boardsSample from "../../test/fixtures/api/intel-investigations.json";
import type {
  ActionRequest,
  BoardHeader,
  Card,
  Evidence,
  Investigation,
  InvestigationObservable,
  Me,
  TimelineEvent,
  TTPReportRow,
} from "@shared/types";
import { BoardReader } from "../BoardReader";
import { lead, lookups } from "../intelTestKit";

export const header = board as unknown as BoardHeader;
export const inv = header.investigation;
export const cards = cardSample as unknown as Card[];
export const events = eventSample as unknown as TimelineEvent[];
export const evidence = evidenceSample as unknown as Evidence[];
export const observables = observableSample as unknown as InvestigationObservable[];
export const ttps = ttpSample as unknown as TTPReportRow[];
export const actions = actionSample as unknown as ActionRequest[];
/** Every board the Intel cell can read (GET /intel/investigations), the recorded one among them. */
export const boards = boardsSample as unknown as Investigation[];

/** The GETs the reader makes, answered with the recorded samples; `over` replaces or adds routes. */
export function readerRoutes(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...lookups,
    "GET /investigations/:id": header,
    "GET /investigations/:id/cards": cards,
    "GET /investigations/:id/events": events,
    "GET /investigations/:id/evidence": evidence,
    "GET /investigations/:id/observables": observables,
    "GET /investigations/:id/ttp-reports": ttps,
    "GET /investigations/:id/action-requests": actions,
    "GET /investigations/:id/plan": planSample,
    "GET /intel/investigations": boards,
    ...over,
  };
}

/** The recorded board with its investigation changed (status, summaries, origin…). */
export function boardWith(o: Partial<Investigation>, h: Partial<BoardHeader> = {}): BoardHeader {
  return { ...header, ...h, investigation: { ...inv, ...o } };
}

/** The recorded board as closed. */
export const closedBoard = boardWith({
  raw_status: "closed",
  status: { code: "closed", label: "Closed", stage: null },
});

/** Open the reader on the recorded board for `me`, with the routes `over` replaces or adds. */
export function openReader(over: Record<string, unknown> = {}, me: Me = lead): ReturnType<typeof mockApi> {
  const api = mockApi(readerRoutes(over));
  renderPage(<BoardReader />, { me, path: "/b/:id", url: `/b/${inv.id}` });
  return api;
}
