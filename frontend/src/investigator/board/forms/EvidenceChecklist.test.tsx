import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Evidence } from "@shared/types";
import { nth } from "../../../test/render";
import evidenceSample from "../../../test/fixtures/api/investigation-evidence.json";
import { EvidenceChecklist } from "./EvidenceChecklist";

const evidence = evidenceSample as unknown as Evidence[];
const second = nth(evidence, 1);

function renderChecklist(selected: string[] = []) {
  const onChange = vi.fn();
  render(<EvidenceChecklist evidence={evidence} selected={selected} onChange={onChange} />);
  return onChange;
}

describe("evidence checklist", () => {
  it("names its group of checkboxes from the field's label (regression: the label named nothing)", () => {
    renderChecklist();

    const group = screen.getByRole("group", { name: "Evidence" });

    expect(within(group).getAllByRole("checkbox")).toHaveLength(evidence.length);
  });

  it("numbers each item by its place on the board", () => {
    renderChecklist();

    expect(screen.getByRole("checkbox", { name: `E2 ${second.caption}` })).not.toBeChecked();
  });

  it("adds an item when it is ticked", async () => {
    const onChange = renderChecklist([nth(evidence, 0).id]);

    await userEvent.click(screen.getByRole("checkbox", { name: `E2 ${second.caption}` }));

    expect(onChange).toHaveBeenCalledWith([nth(evidence, 0).id, second.id]);
  });

  it("shows nothing when the board has no live evidence", () => {
    render(
      <EvidenceChecklist
        evidence={evidence.map((e) => ({ ...e, tombstoned: true }))}
        selected={[]}
        onChange={vi.fn()}
      />,
    );

    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });
});
