import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { EnvironmentHeader } from "./EnvironmentHeader";

function setup(noModel = false) {
  const on = {
    onCsv: vi.fn(() => Promise.resolve()),
    onUpload: vi.fn(() => Promise.resolve()),
    onOrgMap: vi.fn(() => Promise.resolve()),
  };
  render(<EnvironmentHeader noModel={noModel} {...on} />);
  return on;
}

describe("environment header", () => {
  it.each([
    ["Import systems CSV", "Systems CSV"],
    ["Upload diagram or list", "Diagram or list"],
    ["Import organization map", "Organization map"],
  ])("%s opens its file picker", (button, input) => {
    setup();
    const picker = vi.fn();
    screen.getByLabelText(input).addEventListener("click", picker);

    fireEvent.click(screen.getByRole("button", { name: button }));

    expect(picker).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Systems CSV", "onCsv"],
    ["Diagram or list", "onUpload"],
    ["Organization map", "onOrgMap"],
  ] as const)("hands the file picked in %s to %s only", (input, handler) => {
    const on = setup();
    const file = new File(["hostname\n"], "hosts.csv", { type: "text/csv" });

    fireEvent.change(screen.getByLabelText(input), { target: { files: [file] } });

    expect(on[handler]).toHaveBeenCalledWith(file);
    expect([on.onCsv, on.onUpload, on.onOrgMap].filter((f) => f.mock.calls.length)).toHaveLength(1);
  });

  it.each([
    [false, ".csv,image/png,image/jpeg,application/pdf", "Places the result in blue space after review"],
    [true, ".csv,text/csv", /model policy is off, so only a CSV asset list can be read/],
  ])("with the model policy off (%s), the organization map takes %s", (noModel, accept, title) => {
    setup(noModel);

    expect(screen.getByLabelText("Organization map")).toHaveAttribute("accept", accept);
    expect(screen.getByRole("button", { name: "Import organization map" })).toHaveAttribute(
      "title",
      expect.stringMatching(title),
    );
  });

  it("takes diagrams and lists for the workspace whatever the model policy", () => {
    setup(true);

    expect(screen.getByLabelText("Diagram or list")).toHaveAttribute(
      "accept",
      ".csv,.txt,image/png,image/jpeg,application/pdf",
    );
    expect(screen.getByLabelText("Systems CSV")).toHaveAttribute("accept", ".csv,text/csv");
  });
});
