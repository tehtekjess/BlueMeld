import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { makeMe, renderPage } from "../../test/render";
import { Button } from "./Button";

describe("key hints on buttons", () => {
  it("shows a button's key while the person shows the advanced tools", () => {
    renderPage(<Button kbd="⇧T">Report as TTP</Button>, { me: makeMe({ user: { show_advanced_tools: true } }) });

    expect(screen.getByRole("button", { name: "Report as TTP ⇧T" })).toBeInTheDocument();
  });

  it("hides it in the simpler view, keeping the button", () => {
    renderPage(<Button kbd="⇧T">Report as TTP</Button>, { me: makeMe({ user: { show_advanced_tools: false } }) });

    expect(screen.getByRole("button", { name: "Report as TTP" })).toBeInTheDocument();
    expect(document.querySelector(".kbd")).toBeNull();
  });

  it("shows it when nobody is signed in to ask (a component rendered alone)", () => {
    render(<Button kbd="E">Event</Button>);

    expect(screen.getByRole("button", { name: "Event E" })).toBeInTheDocument();
  });
});
