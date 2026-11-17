import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, nth, reply } from "../../../test/render";
import { AskGold } from "./AskGold";
import { me, recordedBoard, renderInBoard } from "../boardTestKit";
import cards from "../../../test/fixtures/api/investigation-cards.json";

const inv = recordedBoard.investigation;
const gold = me.org.labels.gold;
const card = nth(cards, 0);

function renderAsk(cardId?: string) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderInBoard(<AskGold invId={inv.id} cardId={cardId} onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved };
}

function asked(api: ReturnType<typeof mockApi>) {
  return api.called(`POST /investigations/${inv.id}/assistance-requests`).map((c) => c.body);
}

describe("Ask Gold", () => {
  it("is titled with the organization's name for Gold", () => {
    mockApi({});
    renderAsk();

    expect(screen.getByRole("heading", { name: `Ask ${gold}` })).toBeInTheDocument();
  });

  it.each([
    ["an empty question", ""],
    ["a blank question", "   "],
  ])("cannot send %s", async (_what, text) => {
    mockApi({});
    renderAsk();

    await userEvent.type(screen.getByRole("textbox"), `${text}{Tab}`);

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("sends the question about a card to Gold, and says so", async () => {
    const api = mockApi({ "POST /investigations/:id/assistance-requests": {} });
    const { onClose, onSaved } = renderAsk(card.id);
    await userEvent.type(screen.getByRole("textbox"), "How do I pull the process tree?");

    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(`Question sent to ${gold}`));
    expect(asked(api)).toEqual([
      { platform: "CrowdStrike", question: "How do I pull the process tree?", card_id: card.id },
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("sends a question on another platform, about no card", async () => {
    const api = mockApi({ "POST /investigations/:id/assistance-requests": {} });
    const { onSaved } = renderAsk();
    await userEvent.selectOptions(screen.getByRole("combobox"), "Splunk");
    await userEvent.type(screen.getByRole("textbox"), "Which index has the proxy logs?");

    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(asked(api)).toEqual([{ platform: "Splunk", question: "Which index has the proxy logs?" }]);
  });

  it("keeps the question and toasts a refusal", async () => {
    mockApi({ "POST /investigations/:id/assistance-requests": reply(409, { detail: "The board is closed" }) });
    const { onClose, onSaved } = renderAsk();
    await userEvent.type(screen.getByRole("textbox"), "Anyone there?");

    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is closed"));
    expect(screen.getByRole("textbox")).toHaveValue("Anyone there?");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Cancel", async () => {
    mockApi({});
    const { onClose } = renderAsk();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
