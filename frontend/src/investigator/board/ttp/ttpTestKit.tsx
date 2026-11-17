// Test helpers for the TTP report drawer: the recorded report as a draft of the recorded board,
// gaps like the template's, the routes the drawer reads, and a render of the drawer in the board.
import { screen } from "@testing-library/react";
import { vi } from "vitest";
import { mockApi } from "../../../test/render";
import recorded from "../../../test/fixtures/api/ttp-report.json";
import actors from "../../../test/fixtures/api/threat-actors.json";
import events from "../../../test/fixtures/api/investigation-events.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import type { Gap, LiveGap, Me, Permissions, TTPReport } from "@shared/types";
import type { BoardApi } from "../ctx";
import { me, recordedBoard, renderInBoard } from "../boardTestKit";
import { TTPDrawer } from "./TTPDrawer";

export const inv = recordedBoard.investigation;
export const recordedTtp = recorded as unknown as TTPReport;

/** The recorded report as it stands, under review with Management. */
export function report(o: Partial<TTPReport> = {}): TTPReport {
  return { ...recordedTtp, investigation_id: inv.id, ...o };
}

/** The recorded report as an editable draft of the recorded board. */
export function draft(o: Partial<TTPReport> = {}): TTPReport {
  return report({
    raw_status: "draft",
    status: "draft",
    status_label: { code: "draft", label: "Draft", stage: null },
    editable: true,
    under_review: false,
    current_version: null,
    returned_feedback: null,
    submitted_at: null,
    stored_gaps: [],
    gaps: [],
    ...o,
  });
}

/** A gap the template computes now (not stored yet). */
export function liveGap(code: string, text: string, target: string, o: Partial<LiveGap> = {}): LiveGap {
  return {
    id: null,
    code,
    text,
    blocking: true,
    source: "template",
    target_type: "field",
    target_id: target,
    waived: false,
    waiver_reason: null,
    waivable: true,
    ...o,
  };
}

/** A gap stored by Check, so it can be waived. */
export function storedGap(g: LiveGap, id: string, o: Partial<Gap> = {}): Gap {
  return { ...g, id, open: true, waivable: g.waivable !== false, waived_by: null, waived_by_name: null, ...o } as Gap;
}

/** The routes the drawer and its form read, with `t` as the report. */
export function drawerRoutes(t: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /ttp-reports/:id": t,
    "GET /investigations/:id/cards": [],
    "GET /investigations/:id/events": events,
    "GET /investigations/:id/evidence": evidence,
    "GET /investigations/:id/observables": observables,
    "GET /workspaces/:ws/systems": systems,
    "GET /threat-actors": actors,
    "PATCH /ttp-reports/:id": t,
    ...extra,
  };
}

/** The recorded investigator with the advanced tools hidden (the simpler view). */
export const simpleMe: Me = { ...me, user: { ...me.user, show_advanced_tools: false } };

/** Render the drawer for report `t` in the recorded board (with `ctx` changes, and `ctx.me` signed in). */
export function openDrawer(
  t: TTPReport,
  extra: Record<string, unknown> = {},
  ctx: Partial<BoardApi> & { perms?: Permissions; me?: Me } = {},
): ReturnType<typeof renderInBoard> & { api: ReturnType<typeof mockApi>; onClose: () => void } {
  const api = mockApi(drawerRoutes(t, extra));
  const onClose = vi.fn();
  const out = renderInBoard(<TTPDrawer id={t.id} onClose={onClose} />, { ttpId: t.id, ...ctx });
  return { ...out, api, onClose };
}

/** The drawer, once its report has loaded. */
export function drawerOf(t: TTPReport): Promise<HTMLElement> {
  return screen.findByRole("dialog", { name: `TTP report ${t.key}` });
}
