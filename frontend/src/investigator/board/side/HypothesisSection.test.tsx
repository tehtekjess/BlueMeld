import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, reply } from "../../../test/render";
import { HypothesisSection } from "./HypothesisSection";
import { closedPerms, readerPerms, renderInBoard } from "../boardTestKit";
import hypotheses from "../../../test/fixtures/api/investigation-hypotheses.json";

const PROMPT = "What do you think is happening? Write down your best guess, then test it against what you find.";

describe("Summary tab: hypotheses", () => {
  it("lists the current hypothesis first, then the earlier ones", async () => {
    mockApi({ "GET /investigations/:id/hypotheses": hypotheses });
    renderInBoard(<HypothesisSection onHypothesis={vi.fn()} />);

    await screen.findByText(nth(hypotheses, -1).text);

    expect(screen.getAllByRole("listitem").map((li) => li.firstChild?.textContent)).toEqual(
      [...hypotheses].reverse().map((h) => h.text),
    );
    expect(screen.getByText(String(hypotheses.length))).toBeInTheDocument();
  });

  it("asks what is happening when there is no hypothesis yet", async () => {
    mockApi({ "GET /investigations/:id/hypotheses": [] });
    renderInBoard(<HypothesisSection onHypothesis={vi.fn()} />);

    expect(await screen.findByText(PROMPT)).toBeInTheDocument();
  });

  it("offers the team Set your hypothesis when there is none yet", async () => {
    mockApi({ "GET /investigations/:id/hypotheses": [] });
    const onHypothesis = vi.fn();
    renderInBoard(<HypothesisSection onHypothesis={onHypothesis} />);

    await userEvent.click(await screen.findByRole("button", { name: "Set your hypothesis H" }));

    expect(onHypothesis).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a closed board", closedPerms()],
    ["a reader outside the team", readerPerms()],
  ])("asks, but offers no Set your hypothesis, on %s", async (_who, perms) => {
    mockApi({ "GET /investigations/:id/hypotheses": [] });
    renderInBoard(<HypothesisSection onHypothesis={vi.fn()} />, { perms });

    expect(await screen.findByText(PROMPT)).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: /Set your hypothesis/ })).not.toBeInTheDocument();
  });

  it("explains what a hypothesis is in its title", async () => {
    mockApi({ "GET /investigations/:id/hypotheses": hypotheses });
    renderInBoard(<HypothesisSection onHypothesis={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: "Hypothesis" }));

    expect(screen.getByRole("tooltip")).toHaveTextContent("Your best guess at what is happening");
  });

  it("shows a load error, and Try again loads the list", async () => {
    mockApi({ "GET /investigations/:id/hypotheses": reply(500, { detail: "Database is down" }) });
    renderInBoard(<HypothesisSection onHypothesis={vi.fn()} />);
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the hypotheses");
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument();
    mockApi({ "GET /investigations/:id/hypotheses": hypotheses });

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(nth(hypotheses, 0).text)).toBeInTheDocument();
  });

  it("offers the team Change, which opens the hypothesis form", async () => {
    mockApi({ "GET /investigations/:id/hypotheses": hypotheses });
    const onHypothesis = vi.fn();
    renderInBoard(<HypothesisSection onHypothesis={onHypothesis} />);

    await userEvent.click(screen.getByRole("button", { name: "Change" }));

    expect(onHypothesis).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a closed board", closedPerms()],
    ["a reader outside the team", readerPerms()],
  ])("offers no Change on %s", async (_who, perms) => {
    mockApi({ "GET /investigations/:id/hypotheses": hypotheses });
    renderInBoard(<HypothesisSection onHypothesis={vi.fn()} />, { perms });

    await screen.findByText(nth(hypotheses, 0).text);

    expect(screen.queryByRole("button", { name: "Change" })).not.toBeInTheDocument();
  });
});

describe("Summary tab: hypotheses while they load", () => {
  it("shows a spinner, not the empty prompt, while they load (regression: the empty text showed)", () => {
    mockApi({ "GET /investigations/:id/hypotheses": () => new Promise(() => undefined) });
    renderInBoard(<HypothesisSection onHypothesis={vi.fn()} />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument();
  });
});
