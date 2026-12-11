import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Me } from "@shared/types";
import { RECORDED } from "../../test/investigationPlan";
import { planList } from "../../test/planList";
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

  it("starts an investigation from the question, or from a technical question of its that none works", async () => {
    const { question, hypothesis, rows } = RECORDED.hunter;
    const loose = rows.find((t) => !t.answer)!;
    const plan = { ...RECORDED.hunter, rows: rows.map((t) => (t === loose ? { ...t, investigation: null } : t)) };
    const create = `POST /workspaces/${team.id}/investigations`;
    const api = mockApi({
      [`GET /workspaces/${team.id}/plan/questions/${question.id}/rows`]: plan,
      [`GET /workspaces/${team.id}/plan/requirements`]: requirements,
      [`GET /workspaces/${team.id}/plan/list`]: planList(),
      [`${create}/deconflict`]: [],
      [create]: { investigation: { id: "inv_new" } },
    });
    renderPage(<TeamQuestionPage />, {
      me,
      path: "/w/:wsId/plan/:pqId",
      url: `/w/${team.id}/plan/${question.id}`,
    });
    const dialog = () => within(screen.getByRole("dialog", { name: "New investigation" }));

    await userEvent.click(await screen.findByRole("button", { name: "Start an investigation" }));
    expect(dialog().getByRole("textbox", { name: "Title" })).toHaveValue(question.text);
    await userEvent.keyboard("{Escape}");

    const row = screen.getByText(loose.text, { selector: ".plan-tech-text" }).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Work it in an investigation" }));
    await userEvent.click(within(row).getByRole("button", { name: "Start an investigation" }));
    expect(dialog().getByRole("textbox", { name: "Title" })).toHaveValue(loose.text);
    expect(dialog().getByRole("textbox", { name: "Hypothesis" })).toHaveValue(hypothesis!.text);
    await userEvent.click(dialog().getByRole("button", { name: "Create" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument(); // on the new investigation's board
    await waitFor(() => expect(api.called(create)).toHaveLength(1));
    expect(nth(api.called(create), 0).body).toMatchObject({
      title: loose.text,
      origin: "hypothesis",
      hypothesis: hypothesis!.text,
      plan_question_id: question.id,
      plan_row_id: loose.id,
    });
  });
});
