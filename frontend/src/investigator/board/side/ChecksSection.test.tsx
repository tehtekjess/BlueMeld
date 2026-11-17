import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError } from "@shared/api";
import type { Card } from "@shared/types";
import { mockApi } from "../../../test/render";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import { closedPerms, readerPerms, renderInBoard } from "../boardTestKit";
import { ChecksSection, type CardsQuery } from "./ChecksSection";

const recorded = cards as unknown as Card[];
const [nothingFound, couldNot] = recorded.filter((c) => c.kind === "check");

/** The page's cards query, loaded with `data`. */
function loaded(data: readonly Card[] = recorded): CardsQuery {
  return { data, isError: false, isLoading: false, error: null, refetch: vi.fn() };
}

function renderSection(cardsQuery: CardsQuery = loaded(), o: Parameters<typeof renderInBoard>[1] = {}) {
  mockApi({});
  const onCheck = vi.fn();
  return { ...renderInBoard(<ChecksSection cards={cardsQuery} onCheck={onCheck} />, o), onCheck };
}

function section(): HTMLElement {
  return screen.getByRole("button", { name: "Checks" }).closest("section")!;
}

describe("Summary tab: checks", () => {
  it("lists the board's checks, oldest first, with what came of each, where and when it looked", () => {
    renderSection();

    const rows = within(screen.getByRole("list", { name: "Checks" })).getAllByRole("listitem");

    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Nothing found");
    expect(rows[0]).toHaveTextContent(nothingFound!.body);
    expect(rows[0]).toHaveTextContent("Splunk · proxy logs · 2026-09-14 13:58Z to 2026-09-21 16:58Z");
    expect(rows[1]).toHaveTextContent("Couldn't check: no telemetry");
    expect(rows[1]).toHaveTextContent(couldNot!.body);
    expect(rows[1]).toHaveTextContent("CrowdStrike · EDR telemetry");
    expect(rows[1]).toHaveTextContent("The payroll servers have no Falcon sensor yet");
    expect(within(section()).getByText("2")).toHaveClass("badge");
  });

  it("shows a check's card in the stream when it is clicked", async () => {
    const { ctx } = renderSection();

    await userEvent.click(screen.getByRole("button", { name: couldNot!.body }));

    expect(ctx.focusCard).toHaveBeenCalledWith(couldNot!.id);
  });

  it("offers the team Log a check", async () => {
    const { onCheck } = renderSection();

    await userEvent.click(within(section()).getByRole("button", { name: "Log a check" }));

    expect(onCheck).toHaveBeenCalled();
  });

  it.each([
    ["a reader", readerPerms()],
    ["the team on a closed board", closedPerms()],
  ])("lists the checks for %s, with no Log a check", (_who, perms) => {
    renderSection(loaded(), { perms });

    expect(within(screen.getByRole("list", { name: "Checks" })).getAllByRole("listitem")).toHaveLength(2);
    expect(within(section()).queryByRole("button", { name: "Log a check" })).not.toBeInTheDocument();
  });

  it("says when no check has been logged", () => {
    renderSection(loaded(recorded.filter((c) => c.kind !== "check")));

    expect(screen.getByText(/No checks yet/)).toBeInTheDocument();
    expect(within(section()).getByText("0")).toHaveClass("badge");
  });

  it("waits for the cards while they load", () => {
    renderSection({ ...loaded(), data: undefined, isLoading: true });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("says when the cards could not load, and tries again", async () => {
    const failed = { ...loaded(), data: undefined, isError: true, error: new ApiError(500, "Server error") };
    renderSection(failed);

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(screen.getByText("Could not load the checks")).toBeInTheDocument();
    expect(failed.refetch).toHaveBeenCalled();
  });

  it("explains what a check is", async () => {
    renderSection();

    await userEvent.click(screen.getByRole("button", { name: "Checks" }));

    expect(screen.getByRole("tooltip")).toHaveTextContent("A search that found nothing, or that couldn't be run");
  });
});
