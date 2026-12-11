import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import type { Me } from "@shared/types";
import { RECORDED } from "../../test/investigationPlan";
import { mockApi, nth, renderPage } from "../../test/render";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import requirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import { TeamQuestionPage } from "./TeamQuestionPage";

const me = meInvestigator as unknown as Me;
const team = nth(me.workspaces, 0);

describe("The investigation plan of a question, in the investigator", () => {
  it("is the one its address names, on the plan of the team it names", async () => {
    const { question } = RECORDED.hunter;
    const api = mockApi({
      [`GET /workspaces/${team.id}/plan/questions/${question.id}/rows`]: RECORDED.hunter,
      [`GET /workspaces/${team.id}/plan/requirements`]: requirements,
    });
    renderPage(<TeamQuestionPage />, {
      me,
      path: "/w/:wsId/plan/:pqId",
      url: `/w/${team.id}/plan/${question.id}`,
    });

    expect(await screen.findByRole("heading", { level: 1, name: question.text })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: `Plan · ${team.name}` })).toHaveAttribute(
      "href",
      `/w/${team.id}/plan#${question.id}`,
    );
    expect(api.unmatched).toEqual([]);
  });
});
