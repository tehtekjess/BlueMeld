import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { Me, Question } from "../types";
import { mockApi, nth, renderPage, reply } from "../../test/render";
import questions from "../../test/fixtures/api/workspace-questions.json";
import evidence from "../../test/fixtures/api/investigation-evidence.json";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import { QuestionCard, type QuestionCardProps } from "./QuestionCard";

const me = meInvestigator as unknown as Me; // labels the Intel cell "Fusion cell"
const recorded = questions as unknown as Question[];
const answered = nth(recorded, 0); // about an observable, for the Intel cell, answered by Ivy Chen
const forTeam = nth(recorded, 1); // about board #4, for the team
const forAlice = nth(recorded, 2); // about the campaign, for Alice Hunter
const fromIntel = nth(recorded, 3); // asked by Ivy Chen of the Intel cell
const [ev1, ev2] = (evidence as unknown as { id: string; caption: string }[]).map((e) => ({
  id: e.id,
  caption: e.caption,
}));

function renderCard(props: Partial<QuestionCardProps> = {}, routes: Record<string, unknown> = {}) {
  const api = mockApi(routes);
  const onChanged = vi.fn();
  renderPage(<QuestionCard q={forTeam} teamName="Blue team 1" onChanged={onChanged} {...props} />, { me });
  return { api, onChanged };
}

const answerPath = `POST /questions/${forTeam.id}/answer`;
const typeAnswer = (text: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Answer" }), { target: { value: text } });

describe("question card", () => {
  it("shows the question, who asked it and whom it is for", () => {
    renderCard();

    expect(screen.getByText(forTeam.text)).toBeInTheDocument();
    expect(screen.getByText("open")).toBeInTheDocument();
    expect(screen.getByText(/asked · for/).textContent).toBe(
      `Blue team 1 ${forTeam.asked_by.name} asked · for everyone in Blue team 1`,
    );
  });

  it.each([
    ["a person, by name", forAlice, "for Alice Hunter"],
    ["the Intel cell, by the organization's name", answered, "for everyone in the Fusion cell"],
    ["the team, asked from the Intel cell", fromIntel, "Fusion cell Ivy Chen asked · for everyone in Blue team 1"],
  ])("names %s", (_case, q, text) => {
    renderCard({ q });

    expect(screen.getByText(/asked · for/)).toHaveTextContent(text);
  });

  it("names the review a question came from", () => {
    renderCard({ q: { ...forTeam, source: { type: "review", key: "BLUE1-T3" } } });

    expect(screen.getByText(/asked · for/)).toHaveTextContent("from the BLUE1-T3 review");
  });

  it("shows the question's item as a link to it, when it can be shown", () => {
    const onAnchor = vi.fn();
    renderCard({ onAnchor });

    fireEvent.click(screen.getByRole("button", { name: forTeam.anchor.label }));

    expect(onAnchor).toHaveBeenCalledWith(forTeam);
  });

  it("shows the question's item as text otherwise", () => {
    renderCard();

    expect(screen.getByText(forTeam.anchor.label)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: forTeam.anchor.label })).not.toBeInTheDocument();
  });

  it("offers no actions in the past", () => {
    renderCard({ readOnly: true, canRemove: true });

    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});

describe("answering a question", () => {
  it.each([
    ["Mark answered", "answered", "Answered"],
    ["Can't answer", "cant", "Marked as can't answer"],
  ])("sends the answer with %s", async (button, status, toast) => {
    const out = { ...forTeam, status };
    const { api, onChanged } = renderCard({}, { [answerPath]: out });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    typeAnswer("  The session came from WKS-OPS-11  ");
    fireEvent.click(screen.getByRole("button", { name: button }));

    expect(await screen.findByText(toast)).toBeInTheDocument();
    expect(api.called(answerPath)[0]?.body).toEqual({
      status,
      answer: "The session came from WKS-OPS-11",
      evidence_ids: [],
    });
    expect(onChanged).toHaveBeenCalledWith(out);
    expect(screen.queryByRole("textbox", { name: "Answer" })).not.toBeInTheDocument();
  });

  it.each([
    ["Mark answered", "Write the answer first"],
    ["Can't answer", "Say why it can't be answered"],
  ])("asks for the text first with %s", async (button, warning) => {
    const { api } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    typeAnswer("  ");
    fireEvent.click(screen.getByRole("button", { name: button }));

    expect((await screen.findAllByText(warning)).length).toBeGreaterThan(0);
    expect(api.called(answerPath)).toHaveLength(0);
  });

  it("attaches the evidence picked, and not the evidence unpicked", async () => {
    const { api } = renderCard({ evidence: [ev1!, ev2!] }, { [answerPath]: forTeam });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    fireEvent.click(screen.getByRole("checkbox", { name: ev1!.caption }));
    fireEvent.click(screen.getByRole("checkbox", { name: ev2!.caption }));
    fireEvent.click(screen.getByRole("checkbox", { name: ev1!.caption }));
    typeAnswer("See the proxy log");
    fireEvent.click(screen.getByRole("button", { name: "Mark answered" }));

    await waitFor(() => expect(api.called(answerPath)).toHaveLength(1));
    expect(api.called(answerPath)[0]?.body).toMatchObject({ evidence_ids: [ev2!.id] });
  });

  it("offers no evidence when the board has none", () => {
    renderCard({ evidence: [] });

    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(screen.queryByText("Attach evidence from the board")).not.toBeInTheDocument();
  });

  it("closes the form on Cancel without sending anything", () => {
    const { api } = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByRole("button", { name: "Answer" })).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });

  it("keeps the answer and says why when sending fails", async () => {
    const { onChanged } = renderCard({}, { [answerPath]: reply(409, { detail: "The question was removed" }) });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    typeAnswer("Found it");
    fireEvent.click(screen.getByRole("button", { name: "Mark answered" }));

    expect(await screen.findByText("The question was removed")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("Found it");
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark answered" })).toBeEnabled());
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe("removing and reopening", () => {
  it("removes a question its asker or a lead may remove", async () => {
    const { api, onChanged } = renderCard({ canRemove: true }, { "DELETE /questions/:id": {} });

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(await screen.findByText("Question removed")).toBeInTheDocument();
    expect(api.called(`DELETE /questions/${forTeam.id}`)).toHaveLength(1);
    expect(onChanged).toHaveBeenCalledWith(null);
  });

  it("offers no Remove to anyone else", () => {
    renderCard({ canRemove: false });

    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("says why a question could not be removed", async () => {
    const { onChanged } = renderCard(
      { canRemove: true },
      { "DELETE /questions/:id": reply(403, { detail: "Only its asker may remove it" }) },
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(await screen.findByText("Only its asker may remove it")).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("shows an answer, who gave it, and reopens the question", async () => {
    const reopened = { ...answered, status: "open" as const };
    const { api, onChanged } = renderCard({ q: answered }, { "POST /questions/:id/reopen": reopened });

    expect(screen.getByText(answered.answer)).toBeInTheDocument();
    expect(screen.getByText(/Ivy Chen \(Fusion cell\) ·/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(reopened));
    expect(api.called(`POST /questions/${answered.id}/reopen`)).toHaveLength(1);
  });

  it.each([
    ["Reopen", { q: answered }, "POST /questions/:id/reopen", `POST /questions/${answered.id}/reopen`],
    ["Remove", { canRemove: true }, "DELETE /questions/:id", `DELETE /questions/${forTeam.id}`],
  ])(
    "sends %s once when it is clicked again before the list has the change (regression: each click sent it again)",
    async (name, props, route, path) => {
      const onChanged = vi.fn(() => new Promise<void>(() => undefined));
      const { api } = renderCard({ ...props, onChanged }, { [route]: answered });
      const button = screen.getByRole("button", { name });

      fireEvent.click(button);
      fireEvent.click(button);
      await waitFor(() => expect(onChanged).toHaveBeenCalled());
      fireEvent.click(button);

      expect(api.called(path)).toHaveLength(1);
      expect(button).toBeDisabled();
    },
  );

  it("says why a question could not be reopened", async () => {
    renderCard({ q: answered }, { "POST /questions/:id/reopen": reply(409, { detail: "The board is closed" }) });

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));

    expect(await screen.findByText("The board is closed")).toBeInTheDocument();
  });

  it("shows the evidence attached to an answer", () => {
    renderCard({ q: { ...answered, evidence: [{ ...ev1!, investigation_id: null }] } });

    expect(screen.getByText(ev1!.caption)).toBeInTheDocument();
  });

  it("shows why a question can't be answered, without a byline when nobody is named", () => {
    renderCard({ q: { ...answered, status: "cant", answer: "The logs are gone", answered_by: null } });

    expect(screen.getByText("can't answer")).toBeInTheDocument();
    expect(screen.getByText("The logs are gone")).toHaveClass("cant");
    expect(screen.queryByText(/ · /, { selector: ".qcard-answer .tiny" })).not.toBeInTheDocument();
  });
});
