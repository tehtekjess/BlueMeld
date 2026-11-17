// Test helpers for the Intel lead's version check: the recorded draft of the report in Intel review,
// variants of it, and a render of the page with the routes it reads.
import { mockApi, nth, renderPage } from "../../test/render";
import draftSample from "../../test/fixtures/api/intel-version-draft.json";
import type { DraftGap, Me, TTPReport, VersionDraft } from "@shared/types";
import { lead, lookups } from "../intelTestKit";
import { inReview } from "../review/reviewTestKit";
import { VersionEditor } from "../VersionEditor";

/** The draft of v1 of the report in Intel review: two open items (TLP and change note). */
export const draft = draftSample as unknown as VersionDraft;

/** The same draft with nothing left to do. */
export const cleanDraft: VersionDraft = {
  ...draft,
  tlp: "AMBER",
  change_note: "Initial report.",
  check: [],
  blocking: 0,
};

/** A waivable check item, stored (with an id) unless `id` is given as null. */
export function waivableItem(over: Partial<DraftGap> = {}): DraftGap {
  return {
    ...nth(draft.check, 0),
    code: "v_systems",
    text: "The report names no system; its replay will be a card without movement.",
    waivable: true,
    id: "gap_systems",
    ...over,
  };
}

/** Where the version check saves the draft. */
export const SAVE_ROUTE = `PUT /intel/ttp-reports/${inReview.id}/version-draft`;
/** Where the version check reads the draft. */
export const DRAFT_ROUTE = `GET /intel/ttp-reports/${inReview.id}/version-draft`;
/** Where a forward goes. */
export const FORWARD_ROUTE = `POST /intel/ttp-reports/${inReview.id}/forward`;

/** Render the version check of report `t` with draft `d` for `me`; `over` replaces or adds routes. */
export function renderCheck(
  d: VersionDraft = draft,
  me: Me = lead,
  over: Record<string, unknown> = {},
  t: TTPReport = inReview,
): ReturnType<typeof mockApi> {
  const api = mockApi({
    ...lookups,
    "GET /ttp-reports/:id": t,
    "GET /intel/ttp-reports/:id/version-draft": d,
    ...over,
  });
  renderPage(<VersionEditor />, { me, path: "/t/:id/version", url: `/t/${t.id}/version` });
  return api;
}
