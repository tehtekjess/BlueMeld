import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import cards from "../../test/fixtures/api/investigation-cards.json";
import type { Card, Chip } from "../types";
import { ChipRow } from "./ChipRow";
import { ChipText } from "./ChipText";

const note = (cards as unknown as Card[]).find((c) => c.kind === "note" && c.chips.length >= 2)!;
const [first, second] = [...note.chips].sort((a, b) => a.start - b.start) as [Chip, Chip];
const marks = () => [...document.querySelectorAll("mark")].map((m) => m.textContent);

describe("ChipText", () => {
  it("highlights each chip in the text and keeps the text around it", () => {
    render(<ChipText text={note.body} chips={note.chips} />);

    expect(marks()).toEqual([first.value, second.value]);
    expect(document.querySelector(".card-text")!.textContent).toBe(note.body);
  });

  it("titles a chip with what it is", () => {
    render(<ChipText text={note.body} chips={[first]} />);

    expect(screen.getByText(first.value).closest("mark")).toHaveAttribute(
      "title",
      expect.stringContaining(first.value),
    );
  });

  it("opens the tag menu at a clicked chip", () => {
    const onChip = vi.fn();
    render(<ChipText text={note.body} chips={[first]} onChip={onChip} />);

    fireEvent.click(screen.getByText(first.value));

    expect(onChip).toHaveBeenCalledWith(first, screen.getByText(first.value));
  });

  it("does not pass a chip click on to the card", () => {
    const onCard = vi.fn();
    render(
      <div onClick={onCard}>
        <ChipText text={note.body} chips={[first]} onChip={vi.fn()} />
      </div>,
    );

    fireEvent.click(screen.getByText(first.value));

    expect(onCard).not.toHaveBeenCalled();
  });

  it("keeps the layout in monospace", () => {
    render(<ChipText text={"line 1\n  line 2"} chips={[]} mono />);

    expect(document.querySelector("pre.card-pre")!.textContent).toBe("line 1\n  line 2");
  });

  it.each([
    ["a chip at the very start", { start: 0, end: 3 }, ["IDS"]],
    ["a chip at the very end", { start: 4, end: 10 }, ["alert!"]],
    ["the whole text", { start: 0, end: 10 }, ["IDS alert!"]],
  ])("highlights %s", (_case, span, shown) => {
    render(<ChipText text="IDS alert!" chips={[{ ...first, ...span }]} />);

    expect(marks()).toEqual(shown);
    expect(document.querySelector(".card-text")!.textContent).toBe("IDS alert!");
  });

  it.each([
    ["one that ends past the text", { start: 5, end: 99 }],
    ["an empty one", { start: 3, end: 3 }],
    ["a reversed one", { start: 6, end: 2 }],
  ])("leaves out a chip that doesn't fit: %s", (_case, span) => {
    render(<ChipText text="IDS alert!" chips={[{ ...first, ...span }]} />);

    expect(marks()).toEqual([]);
    expect(document.querySelector(".card-text")!.textContent).toBe("IDS alert!");
  });

  it("keeps the outer chip of two that overlap", () => {
    const outer = { ...first, start: 0, end: 9, value: "IDS alert" };
    const inner = { ...second, start: 4, end: 9, value: "alert" };

    render(<ChipText text="IDS alert!" chips={[inner, outer]} />);

    expect(marks()).toEqual(["IDS alert"]);
  });

  it.each([
    ["an IOC", { ioc: "yes" }, "ioc"],
    ["an IOC candidate", { ioc: "candidate" }, "ioc-candidate"],
    ["a chip tagged by hand", { source: "manual" }, "manual"],
    ["a confirmed chip", { confirmed: true }, "confirmed"],
  ] as const)("marks %s", (_case, over, cls) => {
    render(<ChipText text={note.body} chips={[{ ...first, ...over }]} />);

    expect(document.querySelector("mark")).toHaveClass(cls);
  });
});

describe("ChipRow", () => {
  it("shows one chip per type and value", () => {
    render(<ChipRow chips={[first, { ...first, start: 99, end: 105 }, second]} />);

    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("shows nothing without chips", () => {
    const { container } = render(<ChipRow chips={[]} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("opens the tag menu at a clicked chip", () => {
    const onChip = vi.fn();
    render(<ChipRow chips={[first]} onChip={onChip} />);

    fireEvent.click(screen.getByRole("button"));

    expect(onChip).toHaveBeenCalledWith(first, screen.getByRole("button"));
  });

  it.each([
    ["a tagged chip", true, false, /change type, flag IOC, or remove$/],
    ["an untagged chip", false, true, /^Tag as an observable on this investigation$/],
  ])("lets %s be clicked while tagging is closed", (_case, confirmed, disabled, title) => {
    render(<ChipRow chips={[{ ...first, confirmed }]} disabled />);

    expect(screen.getByRole("button")).toHaveProperty("disabled", disabled);
    expect(screen.getByRole("button")).toHaveAttribute("title", expect.stringMatching(title));
  });

  it("marks an IOC", () => {
    render(<ChipRow chips={[{ ...first, ioc: "yes" }]} />);

    expect(screen.getByRole("button")).toHaveClass("ioc");
    expect(screen.getByText("IOC")).toHaveClass("chip-ioc");
  });
});
