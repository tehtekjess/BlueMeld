import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Card } from "@shared/types";
import { me } from "../boardTestKit";
import { boardLoaded, card, cardEl, giveLayout, mockBoard, openBoard, recordedCards } from "../page/pageTestKit";

const recordedCheck = recordedCards.find((c) => c.kind === "check")!;
/** A check of the signed-in lead's, with a timestamp in its text. */
const check: Card = {
  ...recordedCheck,
  id: "crd_check",
  author_id: me.user.id,
  body: "2026-09-21T14:31:07Z beacon looked for on the other finance workstations",
};
const LINK = "https://splunk.example/en-US/app/search/search?sid=1";
const query = card({
  id: "crd_query",
  kind: "query",
  body: "index=proxy dest=203.0.113.44",
  author_id: me.user.id,
  meta: { platform: "Splunk", span_from: "2026-09-21T13:00:00Z", span_to: "2026-09-21T15:00:00Z", link: LINK },
});
const excerpt = recordedCards.find((c) => c.kind === "excerpt")!;

async function open(cards: Card[]) {
  mockBoard({ cards, extra: { "POST /investigations/:id/events/suggest": [] } });
  openBoard();
  await boardLoaded();
}

function menuOf(c: Card): string[] {
  fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "More" }));
  return Array.from(cardEl(c.id).querySelectorAll(".menu button")).map((b) =>
    b.textContent.replace(/\s+/g, " ").trim(),
  );
}

beforeEach(giveLayout);

describe("A check on the board", () => {
  it("offers its author Edit and Delete, but no Select, Promote or Search details", async () => {
    await open([check]);

    expect(menuOf(check)).toEqual(["Pin T", "Ask Gold cell about this", "Edit", "Delete card"]);
  });

  it("offers a lead Delete on a check another member logged", async () => {
    await open([recordedCheck]);

    expect(menuOf(recordedCheck)).toContain("Delete card");
  });

  it("offers no Make events, though its text has a timestamp", async () => {
    await open([check, excerpt]);

    expect(within(cardEl(check.id)).queryByRole("button", { name: "Make events" })).not.toBeInTheDocument();
    expect(within(cardEl(excerpt.id)).getByRole("button", { name: "Make events" })).toBeInTheDocument();
  });

  it("is never picked for a TTP report, even with Ctrl+click", async () => {
    await open([check]);

    fireEvent.click(cardEl(check.id), { ctrlKey: true });

    expect(screen.queryByText("1 card")).not.toBeInTheDocument();
  });

  it("isn't read for events: Suggest events with a check selected asks which card, and leaves checks out", async () => {
    await open([check, excerpt]);
    fireEvent.click(cardEl(check.id));

    fireEvent.keyDown(window, { key: "2" });
    fireEvent.click(within(screen.getByRole("complementary")).getByRole("button", { name: "Suggest events" }));

    await waitFor(() =>
      expect(document.querySelector(".modal-head h2")).toHaveTextContent("Suggest events from which card?"),
    );
    const options = within(document.querySelector<HTMLElement>(".modal")!).getAllByRole("button", { name: /·/ });
    expect(options.map((o) => o.textContent)).toEqual([expect.stringMatching(/excerpt ·/)]);
  });
});

describe("A query card's search details on the board", () => {
  it("shows the span searched and opens the search", async () => {
    await open([query]);

    const el = cardEl(query.id);
    expect(within(el).getByText(/Searched 2026-09-21 13:00Z to 2026-09-21 15:00Z/)).toBeInTheDocument();
    expect(within(el).getByRole("link", { name: /Open the search/ })).toHaveAttribute("href", LINK);
  });

  it("offers its author Search details, after Edit", async () => {
    await open([query]);

    expect(menuOf(query)).toEqual([
      "Select for a TTP report X",
      "Pin T",
      "Promote to evidence O",
      "Ask Gold cell about this",
      "Edit",
      "Search details…",
      "Delete card",
    ]);
  });

  it("offers no Search details on someone else's query", async () => {
    const theirs = { ...query, id: "crd_their_query", author_id: recordedCheck.author_id };
    await open([theirs]);

    expect(menuOf(theirs)).not.toContain("Search details…");
  });
});
