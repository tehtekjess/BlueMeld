import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderPage } from "../../test/render";
import report from "../../test/fixtures/api/ttp-report.json";
import type { Completeness } from "../types";
import { CompletenessMeter } from "./CompletenessMeter";

const recorded: Completeness = report.completeness;
const of = (required_met: number, required_total: number, recommended_met = 0, recommended_total = 0) => ({
  required_met,
  required_total,
  recommended_met,
  recommended_total,
  percent: 0,
});

const meter = () => document.querySelector(".completeness")!;
const fill = () => document.querySelector<HTMLElement>(".completeness-fill")!;

describe("CompletenessMeter", () => {
  it("counts the required and recommended fields met", () => {
    render(<CompletenessMeter c={recorded} />);

    expect(meter()).toHaveTextContent(
      `${recorded.required_met}/${recorded.required_total} required · ${recorded.recommended_met}/${recorded.recommended_total} recommended`,
    );
    expect(meter()).toHaveAttribute(
      "title",
      `Required ${recorded.required_met}/${recorded.required_total} · recommended ${recorded.recommended_met}/${recorded.recommended_total}`,
    );
  });

  it("says how many recommended fields would strengthen the report", () => {
    render(<CompletenessMeter c={of(9, 9, 1, 4)} />);

    expect(screen.getByText("(3 to strengthen)")).toBeInTheDocument();
  });

  it.each([
    ["every recommended field met", of(9, 9, 4, 4)],
    ["no recommended fields", of(9, 9, 0, 0)],
  ])("says nothing about strengthening with %s", (_case, c) => {
    render(<CompletenessMeter c={c} />);

    expect(screen.queryByText(/to strengthen/)).not.toBeInTheDocument();
  });

  it.each([
    ["every required field met", of(9, 9), "tone-ok", "100%"],
    ["no required fields", of(0, 0), "tone-ok", "100%"],
    ["just under all", of(8, 9), "tone-warn", "89%"],
    ["exactly 60%", of(3, 5), "tone-warn", "60%"],
    ["just under 60%", of(59, 100), "tone-danger", "59%"],
    ["none", of(0, 4), "tone-danger", "0%"],
  ])("colours and fills the bar for %s", (_case, c, tone, width) => {
    render(<CompletenessMeter c={c} />);

    expect(meter()).toHaveClass(tone);
    expect(fill()).toHaveStyle({ width });
  });

  it("shows only the bar and a percentage when compact", () => {
    render(<CompletenessMeter c={of(2, 3, 1, 4)} compact />);

    expect(meter()).toHaveClass("compact");
    expect(meter()).toHaveTextContent(/^67%$/);
  });
});

describe("CompletenessMeter: explained", () => {
  it("says what completeness means on focus, named by its counts", async () => {
    renderPage(<CompletenessMeter c={of(3, 5, 2, 4)} compact explain />);
    const meterButton = screen.getByRole("button", { name: "Required 3/5 · recommended 2/4" });

    await userEvent.tab();

    expect(meterButton).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("How much of what the technique's template requires");
    expect(meter()).not.toHaveAttribute("title");
  });

  it("is no button unless asked, as inside a list row's button", () => {
    render(<CompletenessMeter c={of(3, 5)} compact />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
