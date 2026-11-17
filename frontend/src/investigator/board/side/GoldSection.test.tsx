import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, nth, reply } from "../../../test/render";
import { GoldSection } from "./GoldSection";
import { closedPerms, readerPerms, recordedBoard, renderInBoard } from "../boardTestKit";
import goldQueue from "../../../test/fixtures/api/gold-assistance.json";

const open = nth(goldQueue, 0);
const answered = {
  ...open,
  id: `${open.id}_answered`,
  status: "answered",
  platform: "Splunk",
  question: "Which index?",
};
const resolved = {
  ...open,
  id: `${open.id}_resolved`,
  status: "resolved",
  platform: "Elastic",
  question: "Which field?",
};
const gold = recordedBoard.labels.gold;

describe("Summary tab: questions to Gold", () => {
  it("lists the questions under the organization's name for Gold, with their count", async () => {
    mockApi({ "GET /investigations/:id/assistance-requests": [open, answered, resolved] });
    renderInBoard(<GoldSection onGold={vi.fn()} />);

    expect(await screen.findByText(open.question)).toBeInTheDocument();
    expect(screen.getByText(`Questions to ${gold}`)).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it.each([open, answered, resolved])("shows a $status question with its status and platform", async (q) => {
    mockApi({ "GET /investigations/:id/assistance-requests": [open, answered, resolved] });
    renderInBoard(<GoldSection onGold={vi.fn()} />);

    const item = (await screen.findByText(q.question)).closest("li") as HTMLElement;

    expect(item).toHaveTextContent(q.status);
    expect(item).toHaveTextContent(q.platform);
  });

  it("says how Gold answers when no question was asked", async () => {
    mockApi({ "GET /investigations/:id/assistance-requests": [] });
    renderInBoard(<GoldSection onGold={vi.fn()} />);

    expect(
      await screen.findByText("Tool specialists answer platform questions in the stream (G)."),
    ).toBeInTheDocument();
  });

  it("shows a load error naming Gold, not the empty prompt", async () => {
    mockApi({ "GET /investigations/:id/assistance-requests": reply(500, { detail: "Database is down" }) });
    renderInBoard(<GoldSection onGold={vi.fn()} />);

    expect(await screen.findByTestId("load-error")).toHaveTextContent(`Could not load the questions to ${gold}`);
    expect(screen.queryByText(/Tool specialists answer/)).not.toBeInTheDocument();
  });

  it("calls it Gold when the organization has no name for it", async () => {
    mockApi({ "GET /investigations/:id/assistance-requests": [] });
    renderInBoard(<GoldSection onGold={vi.fn()} />, {
      labels: { ...recordedBoard.labels, gold: "" },
    });

    expect(await screen.findByText("Questions to Gold")).toBeInTheDocument();
  });

  it("offers the team Ask, which opens the question form", async () => {
    mockApi({ "GET /investigations/:id/assistance-requests": [] });
    const onGold = vi.fn();
    renderInBoard(<GoldSection onGold={onGold} />);

    await userEvent.click(screen.getByRole("button", { name: "Ask" }));

    expect(onGold).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a closed board", closedPerms()],
    ["the Intel cell", readerPerms()],
  ])("offers no Ask on %s", async (_who, perms) => {
    mockApi({ "GET /investigations/:id/assistance-requests": [open] });
    renderInBoard(<GoldSection onGold={vi.fn()} />, { perms });

    await screen.findByText(open.question);

    expect(screen.queryByRole("button", { name: "Ask" })).not.toBeInTheDocument();
  });
});

describe("Summary tab: questions to Gold while they load", () => {
  it("shows a spinner, not the empty text, while they load (regression: the empty text showed)", () => {
    mockApi({ "GET /investigations/:id/assistance-requests": () => new Promise(() => undefined) });
    renderInBoard(<GoldSection onGold={vi.fn()} />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText("Tool specialists answer platform questions in the stream (G).")).not.toBeInTheDocument();
  });
});
