// Test helpers for the Intel review of a TTP report: the recorded reports (one in Intel review, one
// with Management), the routes the review page reads, and a render of the page.
import { mockApi, renderPage } from "../../test/render";
import cards from "../../test/fixtures/api/investigation-cards.json";
import events from "../../test/fixtures/api/investigation-events.json";
import observables from "../../test/fixtures/api/investigation-observables.json";
import boardTtps from "../../test/fixtures/api/investigation-ttp-reports.json";
import withManagementSample from "../../test/fixtures/api/intel-ttp-report.json";
import reviewSample from "../../test/fixtures/api/intel-ttp-report-review.json";
import versions from "../../test/fixtures/api/ttp-report-versions.json";
import type { Me, TTPReport } from "@shared/types";
import { lead, lookups } from "../intelTestKit";
import { TtpReview } from "../TtpReview";

/** A report the Intel cell has claimed (in Intel review), with no version yet. */
export const inReview = reviewSample as unknown as TTPReport;

/** A report with Management as v1 (pending), attributed by the team. */
export const withManagement = withManagementSample as unknown as TTPReport;

/** The GETs the review page and its tabs make, answered with the recorded samples; `over` replaces
 * or adds routes. */
export function reviewRoutes(t: TTPReport, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...lookups,
    "GET /ttp-reports/:id": t,
    "GET /ttp-reports/:id/versions": versions,
    "GET /investigations/:id/cards": cards,
    "GET /investigations/:id/events": events,
    "GET /investigations/:id/observables": observables,
    "GET /investigations/:id/ttp-reports": boardTtps,
    ...over,
  };
}

/** Render the review of report `t` for `me`, with a mocked API. */
export function renderReview(
  t: TTPReport = inReview,
  me: Me = lead,
  over: Record<string, unknown> = {},
): ReturnType<typeof mockApi> {
  const api = mockApi(reviewRoutes(t, over));
  renderPage(<TtpReview />, { me, path: "/t/:id", url: `/t/${t.id}` });
  return api;
}
