import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Chooser } from "./Chooser";
import cards from "../../../test/fixtures/api/investigation-cards.json";

const options = cards
  .filter((c) => c.kind === "excerpt")
  .map((c) => ({ id: c.id, label: c.body.split("\n")[0] ?? "", sub: `${c.kind} · ${c.author_name}` }));
const picked = options[0]!;

describe("Chooser", () => {
  it("lists the options with their details", () => {
    render(<Chooser title="Suggest events from which card?" options={options} onPick={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getAllByRole("button", { name: /excerpt ·/ })).toHaveLength(options.length);
    expect(screen.getByRole("heading", { name: "Suggest events from which card?" })).toBeInTheDocument();
  });

  it("closes, then hands over the option picked", async () => {
    const order: string[] = [];
    const onClose = vi.fn(() => order.push("close"));
    const onPick = vi.fn(() => order.push("pick"));
    render(<Chooser title="Pick" options={options} onPick={onPick} onClose={onClose} />);

    await userEvent.click(screen.getByText(picked.label));

    expect(onPick).toHaveBeenCalledWith(picked.id);
    expect(order).toEqual(["close", "pick"]);
  });

  it("says what to do when there is nothing to choose", () => {
    render(<Chooser title="Pick" options={[]} onPick={vi.fn()} onClose={vi.fn()} empty="Paste log lines first." />);

    expect(screen.getByText("Paste log lines first.")).toBeInTheDocument();
  });

  it("says there is nothing to choose when no message is given", () => {
    render(<Chooser title="Pick" options={[]} onPick={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByText("Nothing to choose from yet.")).toBeInTheDocument();
  });
});
