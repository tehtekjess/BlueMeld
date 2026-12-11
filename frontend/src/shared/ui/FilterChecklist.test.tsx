import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderPage } from "../../test/render";
import { FilterChecklist, type ChecklistItem } from "./FilterChecklist";
import { Modal } from "./Modal";

function items(n: number, group?: (i: number) => string): ChecklistItem[] {
  return Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, label: `Requirement ${i + 1}`, group: group?.(i) }));
}

function Harness({ list, start = [], one }: { list: ChecklistItem[]; start?: string[]; one?: boolean }) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(start));
  return (
    <FilterChecklist
      legend="Requirements"
      items={list}
      chosen={chosen}
      onChange={setChosen}
      find="Find a requirement"
      none="No requirements yet."
      one={one}
    />
  );
}

const box = (name: string) => screen.getByRole("checkbox", { name });
const find = () => screen.getByRole("searchbox", { name: "Find a requirement" });

describe("A list to tick", () => {
  it("has no filter while the list is short", () => {
    renderPage(<Harness list={items(7)} />);

    expect(screen.getByRole("group", { name: "Requirements" })).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox")).toHaveLength(7);
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.getByText("None chosen")).toBeInTheDocument();
  });

  it("gets a filter once it is long, and keeps what was ticked while it narrows", async () => {
    renderPage(<Harness list={items(20)} start={["r12"]} />);

    expect(screen.getByText("1 of 20 chosen")).toBeInTheDocument();
    await userEvent.type(find(), "requirement 1");

    expect(screen.getAllByRole("checkbox")).toHaveLength(11); // 1 and 10 to 19
    expect(screen.getByText("11 of 20 shown")).toBeInTheDocument();
    await userEvent.click(box("Requirement 13"));
    expect(screen.getByText("2 of 20 chosen")).toBeInTheDocument();
    await userEvent.clear(find());
    expect(box("Requirement 12")).toBeChecked();
    expect(box("Requirement 13")).toBeChecked();
  });

  it("finds an item by the line under it too", async () => {
    const list = items(9).map((i, n) => ({ ...i, hint: n === 4 ? "Posted by Quinn" : "Posted by Lee" }));
    renderPage(<Harness list={list} />);

    await userEvent.type(find(), "quinn");

    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByText("Requirement 5")).toBeInTheDocument();
  });

  it("says when nothing matches, and when there is nothing to tick", async () => {
    const { unmount } = renderPage(<Harness list={items(9)} />);
    await userEvent.type(find(), " zzz ");
    expect(screen.getByText("Nothing matches “zzz”.")).toBeInTheDocument();
    unmount();

    renderPage(<Harness list={[]} />);
    expect(screen.getByText("No requirements yet.")).toBeInTheDocument();
  });

  it("groups items under headings in the order the headings first appear", () => {
    renderPage(<Harness list={items(4, (i) => (i % 2 ? "Collection" : "Exfiltration"))} />);

    const [first, second, ...more] = within(screen.getByRole("group", { name: "Requirements" })).getAllByRole("group");
    expect(first).toHaveAccessibleName("Exfiltration");
    expect(second).toHaveAccessibleName("Collection");
    expect(more).toEqual([]);
    expect(within(second!).getAllByRole("checkbox")).toHaveLength(2);
  });

  it("lists first in a long list what was ticked when it opened, under Chosen, and keeps it there", async () => {
    renderPage(<Harness list={items(8, () => "Collection")} start={["r3"]} />);

    const chosen = screen.getByRole("group", { name: "Chosen" });
    expect(within(chosen).getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getAllByRole("checkbox")[0]).toHaveAccessibleName("Requirement 3");
    await userEvent.click(box("Requirement 3"));
    expect(within(screen.getByRole("group", { name: "Chosen" })).getByRole("checkbox")).not.toBeChecked();
    await userEvent.click(box("Requirement 1"));
    expect(within(screen.getByRole("group", { name: "Collection" })).getAllByRole("checkbox")).toHaveLength(7);
  });

  it("heads the rest Others once Chosen leads a list with no headings of its own", () => {
    renderPage(<Harness list={items(8)} start={["r2"]} />);

    expect(within(screen.getByRole("group", { name: "Chosen" })).getAllByRole("checkbox")).toHaveLength(1);
    expect(within(screen.getByRole("group", { name: "Others" })).getAllByRole("checkbox")).toHaveLength(7);
  });

  it("leaves a short list in its order, with no headings of its own", () => {
    renderPage(<Harness list={items(7)} start={["r2"]} />);

    expect(screen.getAllByRole("checkbox").map((b) => (b as HTMLInputElement).checked)).toEqual([
      false,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(screen.queryByRole("group", { name: "Chosen" })).not.toBeInTheDocument();
  });

  it("counts only what it lists: one chosen that has left the list isn't counted", () => {
    renderPage(<Harness list={items(3)} start={["r2", "r_gone"]} />);

    expect(screen.getByText("1 of 3 chosen")).toBeInTheDocument();
  });

  it("leaves the one chosen in its own place, however long the list, when one is chosen of them all", () => {
    const onChange = vi.fn();
    renderPage(
      <FilterChecklist
        legend="Under"
        items={items(12, (i) => (i < 6 ? "Collection" : "Impact"))}
        chosen={new Set(["r9"])}
        onChange={onChange}
        find="Find"
        none="None"
        one
      />,
    );

    expect(screen.queryByRole("group", { name: "Chosen" })).not.toBeInTheDocument();
    const impact = within(screen.getByRole("group", { name: "Impact" }));
    expect(impact.getByRole("radio", { name: "Requirement 9" })).toBeChecked();
    expect(impact.getAllByRole("radio")).toHaveLength(6);
  });

  it("unticks an item ticked before", async () => {
    const onChange = vi.fn();
    renderPage(
      <FilterChecklist
        legend="Requirements"
        items={items(2)}
        chosen={new Set(["r1"])}
        onChange={onChange}
        find="Find"
        none="None"
      />,
    );

    await userEvent.click(box("Requirement 1"));

    expect([...(onChange.mock.calls[0]![0] as Set<string>)]).toEqual([]);
  });

  it("is ticked by keyboard, and reads a hidden legend out", async () => {
    const onChange = vi.fn();
    renderPage(
      <FilterChecklist
        legend="Hypotheses that support it"
        legendHidden
        items={[{ id: "h1", label: "The actor hides", hint: "Defense evasion" }]}
        chosen={new Set()}
        onChange={onChange}
        find="Find"
        none="None"
      />,
    );

    expect(screen.getByRole("group", { name: "Hypotheses that support it" })).toBeInTheDocument();
    expect(screen.getByText("Hypotheses that support it")).toHaveClass("sr-only");
    expect(screen.getByText("Defense evasion")).toBeInTheDocument();
    await userEvent.tab();
    expect(screen.getByRole("checkbox")).toHaveFocus();
    await userEvent.keyboard(" ");
    expect([...(onChange.mock.calls[0]![0] as Set<string>)]).toEqual(["h1"]);
  });

  it("empties the filter on Escape before the dialog it is in closes", async () => {
    const onClose = vi.fn();
    renderPage(
      <Modal title="Requirements" onClose={onClose}>
        <Harness list={items(9)} />
      </Modal>,
    );
    await userEvent.type(find(), "requirement 2");
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);

    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(find()).toHaveValue("");
    expect(screen.getAllByRole("checkbox")).toHaveLength(9);

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("A list to choose one from", () => {
  const choice = (name: string) => screen.getByRole("radio", { name });

  it("chooses one in the place of the one before, and doesn't count", async () => {
    renderPage(<Harness one list={items(3)} start={["r2"]} />);

    expect(screen.getByRole("radiogroup", { name: "Requirements" })).toBeInTheDocument();
    expect(choice("Requirement 2")).toBeChecked();
    await userEvent.click(choice("Requirement 3"));
    expect(screen.getAllByRole("radio").map((r) => (r as HTMLInputElement).checked)).toEqual([false, false, true]);
    await userEvent.click(choice("Requirement 3")); // it stays chosen
    expect(choice("Requirement 3")).toBeChecked();
    expect(screen.queryByText(/chosen/i)).not.toBeInTheDocument();
  });

  it("is one choice across its headings and its filter, made by keyboard", async () => {
    renderPage(<Harness one list={items(9, (i) => (i < 8 ? "Collection" : "Exfiltration"))} />);

    await userEvent.type(find(), "requirement 8");
    await userEvent.click(choice("Requirement 8"));
    await userEvent.clear(find());
    choice("Requirement 8").focus();
    await userEvent.keyboard("{ArrowDown}");

    expect(choice("Requirement 9")).toBeChecked();
    expect(choice("Requirement 8")).not.toBeChecked();
  });

  it("is apart from another one beside it", async () => {
    renderPage(
      <>
        <Harness one list={items(2)} start={["r1"]} />
        <Harness one list={items(2)} start={["r1"]} />
      </>,
    );

    await userEvent.click(screen.getAllByRole("radio")[3]!);

    expect(screen.getAllByRole("radio").map((r) => (r as HTMLInputElement).checked)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });
});
