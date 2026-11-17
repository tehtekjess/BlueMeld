import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, nth, reply } from "../../../test/render";
import { HypothesisForm } from "./HypothesisForm";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import hypotheses from "../../../test/fixtures/api/investigation-hypotheses.json";

const inv = recordedBoard.investigation;
const current = nth(hypotheses, -1).text;

function renderForm(currentText?: string) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderInBoard(<HypothesisForm invId={inv.id} current={currentText} onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved };
}

function recorded(api: ReturnType<typeof mockApi>) {
  return api.called(`POST /investigations/${inv.id}/hypotheses`).map((c) => c.body);
}

describe("Change the hypothesis", () => {
  it("shows the current hypothesis above the box", () => {
    mockApi({});
    renderForm(current);

    expect(screen.getByText(current)).toBeInTheDocument();
  });

  it("shows no current hypothesis on a board without one", () => {
    mockApi({});
    renderForm();

    expect(screen.queryByText("Current:")).not.toBeInTheDocument();
  });

  it.each([
    ["an empty", ""],
    ["a blank", "   "],
  ])("cannot record %s hypothesis", async (_what, text) => {
    mockApi({});
    renderForm(current);

    await userEvent.type(screen.getByRole("textbox"), `${text}{Tab}`);

    expect(screen.getByRole("button", { name: "Record hypothesis" })).toBeDisabled();
  });

  it("does not send a blank hypothesis with Ctrl+Enter (regression KD-32)", async () => {
    const api = mockApi({ "POST /investigations/:id/hypotheses": reply(422, { detail: "Empty hypothesis" }) });
    renderForm(current);

    await userEvent.type(screen.getByRole("textbox"), "   {Control>}{Enter}{/Control}");

    expect(recorded(api)).toEqual([]);
  });

  it("records once when Ctrl+Enter is pressed twice", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const api = mockApi({ "POST /investigations/:id/hypotheses": async () => (await held, {}) });
    const { onSaved } = renderForm();
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Insider" } });

    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    release();

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(recorded(api)).toEqual([{ text: "Insider" }]);
  });

  it("records a new hypothesis, keeping the history", async () => {
    const api = mockApi({ "POST /investigations/:id/hypotheses": {} });
    const { onClose, onSaved } = renderForm(current);
    await userEvent.type(screen.getByRole("textbox"), "Commodity loader after all");

    await userEvent.click(screen.getByRole("button", { name: "Record hypothesis" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(recorded(api)).toEqual([{ text: "Commodity loader after all" }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("records with Ctrl+Enter", async () => {
    const api = mockApi({ "POST /investigations/:id/hypotheses": {} });
    const { onSaved } = renderForm();

    await userEvent.type(screen.getByRole("textbox"), "Insider{Control>}{Enter}{/Control}");

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(recorded(api)).toEqual([{ text: "Insider" }]);
  });

  it("stays open and toasts a refusal", async () => {
    mockApi({ "POST /investigations/:id/hypotheses": reply(409, { detail: "The board is closed" }) });
    const { onClose, onSaved } = renderForm();
    await userEvent.type(screen.getByRole("textbox"), "Insider");

    await userEvent.click(screen.getByRole("button", { name: "Record hypothesis" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is closed"));
    expect(screen.getByRole("textbox")).toHaveValue("Insider");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
