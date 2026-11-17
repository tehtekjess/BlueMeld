import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import actors from "../../test/fixtures/api/threat-actors.json";
import type { ActorRef } from "../types";
import { actorColor } from "../format";
import { ActorBadge } from "./ActorBadge";

const named = actors.find((a) => !a.is_default) as unknown as ActorRef;
const unknownActor = actors.find((a) => a.is_default) as unknown as ActorRef;

describe("ActorBadge", () => {
  it("shows the actor's name with its colour", () => {
    render(<ActorBadge actor={named} />);

    expect(screen.getByText(named.name)).toBeInTheDocument();
    expect(document.querySelector(".actor-dot")).toHaveStyle({ background: actorColor(named.id) });
  });

  it("says when there is no actor", () => {
    render(<ActorBadge actor={null} />);

    expect(screen.getByText("No actor")).toBeInTheDocument();
  });

  it.each([
    ["suspected", "Suspected"],
    ["likely", "Likely"],
    ["confirmed", "Confirmed"],
  ] as const)("shows a %s attribution", (confidence, label) => {
    render(<ActorBadge actor={named} confidence={confidence} />);

    expect(screen.getByText(label)).toHaveClass("actor-conf");
  });

  it.each([
    ["an unknown attribution", named, "unknown"],
    ["no attribution", named, null],
    ["the default actor", unknownActor, "confirmed"],
  ] as const)("shows no confidence for %s", (_case, actor, confidence) => {
    render(<ActorBadge actor={actor} confidence={confidence} />);

    expect(document.querySelector(".actor-conf")).toBeNull();
  });

  it("greys out the default actor", () => {
    render(<ActorBadge actor={unknownActor} />);

    expect(document.querySelector(".actor-dot")).toHaveStyle({ background: actorColor(null) });
  });

  it("marks an actor a team proposed", () => {
    render(<ActorBadge actor={{ ...named, curation: "proposed" }} />);

    expect(screen.getByTitle("Proposed by a team; not curated into the catalog yet")).toHaveTextContent("proposed");
  });

  it("opens the actor when it can", () => {
    const onClick = vi.fn();
    render(<ActorBadge actor={named} onClick={onClick} size="sm" />);

    fireEvent.click(screen.getByRole("button", { name: named.name }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button")).toHaveAttribute("title", `Open ${named.name}`);
    expect(screen.getByRole("button")).toHaveClass("sm");
  });

  it.each([
    ["sm", true],
    ["md", false],
  ] as const)("comes in the %s size", (size, small) => {
    render(<ActorBadge actor={named} size={size} />);

    expect(document.querySelector(".actor-badge")!.classList.contains("sm")).toBe(small);
  });
});
