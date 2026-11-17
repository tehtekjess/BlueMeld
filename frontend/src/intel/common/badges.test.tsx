import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { IocState } from "@shared/types";
import { IocStateBadge } from "./IocStateBadge";
import { Pill } from "./Pill";

describe("Pill", () => {
  it.each(["danger", "warn", "ok", "info", "accent", "intel"] as const)("shows the %s tone", (tone) => {
    render(<Pill tone={tone}>held</Pill>);

    expect(screen.getByText("held")).toHaveClass("badge", `badge-${tone}`);
  });

  it("is a plain badge without a tone", () => {
    render(<Pill>2 waived</Pill>);

    expect(screen.getByText("2 waived")).toHaveAttribute("class", "badge");
  });
});

describe("IOC state badge", () => {
  it.each([
    ["yes", "IOC", "badge-danger"],
    ["candidate", "IOC candidate", "badge-warn"],
    ["no", "Not an IOC", "badge-outline"],
  ] as const)("shows %s as %s", (state, label, tone) => {
    render(<IocStateBadge state={state} />);

    expect(screen.getByText(label)).toHaveClass("badge", tone);
  });

  it("shows an unassessed observable as a plain badge", () => {
    render(<IocStateBadge state="unassessed" />);

    expect(screen.getByText("Not assessed")).toHaveAttribute("class", "badge");
  });

  it("shows a state it does not know by its name", () => {
    render(<IocStateBadge state={"disputed" as IocState} />);

    expect(screen.getByText("disputed")).toHaveClass("badge");
  });
});
