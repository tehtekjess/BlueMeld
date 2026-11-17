import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hubOf, mockSystemsApi, recordedHub, renderPanel } from "./systemsTestKit";

async function openForm(): Promise<HTMLElement> {
  mockSystemsApi([hubOf(recordedHub)]);
  renderPanel({});
  await userEvent.click(screen.getByRole("button", { name: "New system" }));
  return screen.getByRole("dialog", { name: "New system" });
}

describe("new system: field names", () => {
  it("names the identifier's type and value as one group (regression: the label named nothing)", async () => {
    const form = await openForm();

    const group = within(form).getByRole("group", { name: "Identifier" });

    expect(within(group).getByRole("combobox", { name: "Identifier type" })).toBeInTheDocument();
    expect(within(group).getByRole("textbox", { name: "Identifier value" })).toBeInTheDocument();
  });

  it("names the device select from its label", async () => {
    const form = await openForm();

    expect(within(form).getByLabelText("Device")).toBe(within(form).getByRole("combobox", { name: "Device" }));
  });
});
