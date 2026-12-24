// What is clicked in a system's panel: a name or address that is the machine's too, added to it.
import type { Locator, Page } from "@playwright/test";
import { bold, openTab, side, type Click } from "./clicks";

const panel = (page: Page): Locator => page.getByRole("dialog", { name: /^System/ });

/** `value` added to the system's identifiers, from the board's Systems tab, and the panel closed. */
export function identify(system: string, value: string): Click[] {
  return [
    openTab("Systems"),
    {
      say: `Click ${bold(system)}, in that list.`,
      do: async (page) => {
        await side(page).getByRole("listitem").filter({ hasText: system }).getByRole("button").first().click();
        await panel(page).getByRole("textbox", { name: "Identifier value" }).waitFor();
      },
    },
    {
      say: `Under ${bold("Identifiers")}, paste this into ${bold("Add a name or address")}, and click ${bold("Add")}:`,
      paste: value,
      do: async (page) => {
        await panel(page).getByRole("textbox", { name: "Identifier value" }).fill(value);
        await panel(page).getByRole("button", { name: "Add", exact: true }).click();
        await panel(page)
          .getByRole("button", { name: `Remove ${value}` })
          .waitFor();
      },
    },
    {
      say: `Close the panel with ${bold("×")}, at its top right.`,
      pause: true,
      do: (page) => panel(page).getByRole("button", { name: "Close panel" }).click(),
    },
  ];
}
