import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, reply } from "../../../test/render";
import { CoachAsk } from "./CoachAsk";
import { recordedBoard, renderInBoard } from "../boardTestKit";

const inv = recordedBoard.investigation;

function renderAsk() {
  const onClose = vi.fn();
  renderInBoard(<CoachAsk invId={inv.id} mode={recordedBoard.coach.mode} onClose={onClose} />);
  return { onClose };
}

function asked(api: ReturnType<typeof mockApi>) {
  return api.called(`POST /investigations/${inv.id}/coach`).map((c) => c.body);
}

describe("@coach", () => {
  it("shows the board's coach mode", () => {
    mockApi({});
    renderAsk();

    expect(screen.getByText(new RegExp(`^Mode: ${recordedBoard.coach.mode}\\.`))).toBeInTheDocument();
  });

  it("asks for the next evidence questions when left empty", async () => {
    const api = mockApi({ "POST /investigations/:id/coach": {} });
    const { onClose } = renderAsk();

    await userEvent.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The coach will answer on the board"));
    expect(asked(api)).toEqual([{ message: null }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("sends the question with Ctrl+Enter", async () => {
    const api = mockApi({ "POST /investigations/:id/coach": {} });
    const { onClose } = renderAsk();

    await userEvent.type(screen.getByRole("textbox"), "Is the beacon interval meaningful?{Control>}{Enter}{/Control}");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(asked(api)).toEqual([{ message: "Is the beacon interval meaningful?" }]);
  });

  it("asks once when Ctrl+Enter is pressed twice (regression: the key didn't wait for the question)", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const api = mockApi({ "POST /investigations/:id/coach": async () => (await held, {}) });
    const { onClose } = renderAsk();
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Is the beacon interval meaningful?" } });

    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    release();

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(asked(api)).toHaveLength(1);
  });

  it("does not send on a plain Enter", async () => {
    const api = mockApi({ "POST /investigations/:id/coach": {} });
    renderAsk();

    await userEvent.type(screen.getByRole("textbox"), "first line{Enter}");

    expect(asked(api)).toEqual([]);
  });

  it("stays open and toasts a refusal", async () => {
    mockApi({ "POST /investigations/:id/coach": reply(409, { detail: "The coach is paused for this organization" }) });
    const { onClose } = renderAsk();

    await userEvent.click(screen.getByRole("button", { name: "Ask" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The coach is paused for this organization"));
    expect(onClose).not.toHaveBeenCalled();
  });
});
