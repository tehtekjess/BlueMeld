import { useState, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, latestToast, mockApi, nth, renderPage, reply } from "../../test/render";
import cards from "../../test/fixtures/api/investigation-cards.json";
import board from "../../test/fixtures/api/investigation.json";
import sample from "../../test/fixtures/api/card-revisions.json";
import type { Card, CardHistory } from "../types";
import { CardView } from "./CardView";

const recorded = cards as unknown as Card[];
const history = sample as CardHistory;
const revision = nth(history.revisions, 0);
const edited = recorded.find((c) => c.id === history.card_id)!;
const HISTORY_ROUTE = "GET /cards/:id/revisions";
const FORGET_ROUTE = "DELETE /cards/:id/revisions";
const NEWER = "IDS alert on WKS-FIN-07: repeated HTTPS to 203.0.113.44 every ~60s. Proxy and Sysmon pulled.";

/** The card in a stream that selects a card on a click (`onSelect`), its history answered by `route`. */
function renderCard(card: Card, route: unknown = history, extra: Record<string, unknown> = {}) {
  const onSelect = vi.fn();
  const api = mockApi({ [HISTORY_ROUTE]: route, ...extra });
  renderPage(
    <div onClick={onSelect}>
      <CardView card={card} labels={board.labels} />
    </div>,
  );
  return { api, onSelect };
}

/** The card, and a button that changes it as a live update of the stream would. */
function ChangingCard({ first, then }: { first: Card; then: Card }): ReactElement {
  const [card, setCard] = useState(first);
  return (
    <>
      <button onClick={() => setCard(then)}>Change the card</button>
      <CardView card={card} labels={board.labels} />
    </>
  );
}

const label = () => screen.getByRole("button", { name: "edited" });
const dialog = () => screen.getByRole("dialog", { name: "Edit history" });
const confirmation = () => screen.getByRole("dialog", { name: "Forget this card's history?" });

/** Open the history and wait for its rows. */
async function openHistory(): Promise<void> {
  await userEvent.click(label());
  await within(dialog()).findByText(revision.body);
}

describe("EditedLabel", () => {
  it("is not on a card whose text never changed", () => {
    renderCard({ ...edited, revision_count: 0 });

    expect(screen.getByRole("article")).toHaveTextContent(edited.body);
    expect(screen.queryByRole("button", { name: "edited" })).not.toBeInTheDocument();
  });

  it("says how often the card was edited", () => {
    renderCard({ ...edited, revision_count: 2 });

    expect(label()).toHaveAttribute("title", "Edited 2 times: see the earlier text");
  });

  it("opens the card's history: who edited it, the text before the edit beside the text it left", async () => {
    const { api } = renderCard(edited);

    await userEvent.click(label());

    const row = (await within(dialog()).findByText(revision.body)).closest("tr")!;
    expect(row).toHaveTextContent(revision.edited_by_name);
    expect(within(row).getByText(revision.body)).toHaveClass("diff-del");
    expect(within(row).getByText(history.body)).toHaveClass("diff-add");
    expect(api.called(`GET /cards/${edited.id}/revisions`)).toHaveLength(1);
  });

  it("says which lines an edit removed and added in words, not by colour alone", async () => {
    renderCard(edited);

    await openHistory();

    const removed = within(dialog()).getByText(revision.body);
    const added = within(dialog()).getByText(history.body);
    expect([removed.tagName, added.tagName]).toEqual(["DEL", "INS"]);
    expect(removed).toHaveTextContent(`removed: ${revision.body}`);
    expect(added).toHaveTextContent(`added: ${history.body}`);
  });

  it("says it is loading the history", async () => {
    renderCard(edited, () => new Promise(() => undefined));

    await userEvent.click(label());

    expect(within(dialog()).getByText("Loading…")).toBeInTheDocument();
  });

  it("loads the history again when the card changes while it is open", async () => {
    const newer: CardHistory = { ...history, body: NEWER, revisions: [{ ...revision, id: "crev_newer" }, revision] };
    const answers = [history, newer];
    const api = mockApi({ [HISTORY_ROUTE]: () => answers.shift() ?? newer });
    const changed = { ...edited, body: NEWER, revision_count: 2, updated_at: "2026-10-20T12:00:00Z" };
    renderPage(<ChangingCard first={edited} then={changed} />);
    await openHistory();

    fireEvent.click(screen.getByRole("button", { name: "Change the card" }));

    expect(await within(dialog()).findByText(NEWER)).toBeInTheDocument();
    expect(api.called(`GET /cards/${edited.id}/revisions`)).toHaveLength(2);
  });

  it("opens from the keyboard", async () => {
    renderCard(edited);

    label().focus();
    await userEvent.keyboard("{Enter}");

    expect(await within(dialog()).findByText(revision.body)).toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    renderCard(edited);
    await openHistory();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("doesn't select the card behind it, from the label or the history", async () => {
    const { onSelect } = renderCard(edited);

    await userEvent.click(label());
    await userEvent.click(await within(dialog()).findByText(revision.body));

    expect(onSelect).not.toHaveBeenCalled();
  });

  it("says why the history could not load, and loads it again with Try again", async () => {
    renderCard(edited, failOnce(history));
    await userEvent.click(label());

    expect(await within(dialog()).findByText("Could not load the card's history")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Try again" }));

    expect(await within(dialog()).findByText(revision.body)).toBeInTheDocument();
  });

  it("says when no earlier text is kept any more", async () => {
    renderCard(edited, { ...history, revisions: [] });

    await userEvent.click(label());

    expect(await within(dialog()).findByText("No earlier text")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Forget this history" })).not.toBeInTheDocument();
  });
});

describe("EditedLabel: forgetting the history", () => {
  it("lets a lead forget the history once it is confirmed", async () => {
    const { api } = renderCard(edited, history, { [FORGET_ROUTE]: { ok: true } });
    await openHistory();

    await userEvent.click(within(dialog()).getByRole("button", { name: "Forget this history" }));
    await userEvent.click(within(confirmation()).getByRole("button", { name: "Forget the history" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`DELETE /cards/${edited.id}/revisions`)).toHaveLength(1);
    expect(latestToast()).toHaveTextContent("The card's earlier texts are forgotten");
  });

  it("forgets nothing when the lead cancels", async () => {
    const { api } = renderCard(edited, history, { [FORGET_ROUTE]: { ok: true } });
    await openHistory();

    await userEvent.click(within(dialog()).getByRole("button", { name: "Forget this history" }));
    await userEvent.click(within(confirmation()).getByRole("button", { name: "Cancel" }));

    expect(dialog()).toBeInTheDocument();
    expect(api.called(`DELETE /cards/${edited.id}/revisions`)).toEqual([]);
  });

  it("keeps the confirmation open and says why the history could not be forgotten", async () => {
    const refusal = "Legal hold is in effect; the card's history cannot be forgotten";
    renderCard(edited, history, { [FORGET_ROUTE]: reply(409, { detail: refusal }) });
    await openHistory();

    await userEvent.click(within(dialog()).getByRole("button", { name: "Forget this history" }));
    await userEvent.click(within(confirmation()).getByRole("button", { name: "Forget the history" }));

    expect(await within(confirmation()).findByText(refusal)).toBeInTheDocument();
  });

  it("is not offered to a reader who doesn't lead the card's team", async () => {
    renderCard(edited, { ...history, can_forget: false });

    await openHistory();

    expect(screen.queryByRole("button", { name: "Forget this history" })).not.toBeInTheDocument();
  });
});
