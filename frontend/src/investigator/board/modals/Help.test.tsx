import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_LABELS, makeMe, renderPage } from "../../../test/render";
import { glossary, TERM_IDS } from "@shared/glossary";
import { boardShortcuts, Help, TAG_KEYS } from "./Help";

describe("Keyboard help", () => {
  it("lists every board shortcut and every tag-menu key", () => {
    renderPage(<Help onClose={vi.fn()} />);

    expect(screen.getAllByRole("row")).toHaveLength(boardShortcuts("investigations").length + TAG_KEYS.length);
    expect(screen.getByText("Write a note or paste (focus the composer)")).toBeInTheDocument();
    expect(screen.getByText("In the tag menu")).toBeInTheDocument();
  });

  it("names the adjacent boards in the organization's words", () => {
    const labels = { ...DEFAULT_LABELS, investigations: "Cases" };
    renderPage(<Help onClose={vi.fn()} />, { me: makeMe({ org: { labels } }) });

    expect(screen.getByText("Adjacent cases")).toBeInTheDocument();
  });

  it("shows a pair of keys as two keys", () => {
    renderPage(<Help onClose={vi.fn()} />);

    const row = screen.getByText("Next / previous card").closest("tr") as HTMLElement;

    expect(within(row).getByText("J")).toHaveClass("kbd");
    expect(within(row).getByText("K")).toHaveClass("kbd");
  });

  it("lists every glossary term with its plain meaning and longer explanation", () => {
    renderPage(<Help onClose={vi.fn()} />);

    const list = screen.getByRole("heading", { name: "Glossary" }).nextElementSibling as HTMLElement;
    const words = glossary(DEFAULT_LABELS);
    expect(
      within(list)
        .getAllByRole("term")
        .map((t) => t.textContent),
    ).toEqual(TERM_IDS.map((id) => words[id].term));
    expect(within(list).getAllByRole("definition")[0]).toHaveTextContent(
      `${words.observable.short} ${words.observable.long}`,
    );
  });

  it("names the glossary's cells in the organization's labels", () => {
    const labels = { ...DEFAULT_LABELS, intel_cell: "Fusion cell", gold: "IT Operations" };
    renderPage(<Help onClose={vi.fn()} />, { me: makeMe({ org: { labels } }) });

    const list = screen.getByRole("heading", { name: "Glossary" }).nextElementSibling as HTMLElement;
    expect(within(list).getByText("Fusion cell", { selector: "dt" })).toBeInTheDocument();
    expect(within(list).getByText("IT Operations", { selector: "dt" })).toBeInTheDocument();
    expect(within(list).queryByText("Intel cell", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("closes", async () => {
    const onClose = vi.fn();
    renderPage(<Help onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
