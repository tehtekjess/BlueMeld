// What is clicked to write a TTP report: what it is made from, the technique, the report's own fields in the drawer
// (as steps or as the full form), a gap waived, and the submit.
import type { Locator, Page } from "@playwright/test";
import { bold, side, type Click } from "./clicks";

/** The open report's drawer. */
const drawer = (page: Page): Locator => page.getByRole("dialog", { name: /^TTP report / });

/** Events ticked on the Events tab, each row whose text matches `rows`. */
export function tickEvents(say: string, rows: RegExp): Click {
  return {
    say,
    do: async (page) => {
      const matching = side(page).getByRole("listitem").filter({ hasText: rows });
      await matching.first().waitFor();
      for (const row of await matching.all())
        await row.getByRole("checkbox", { name: "Select for a TTP report" }).check();
    },
  };
}

/** A card of the stream, the newest whose text matches `text`, picked for a TTP report from its menu. */
export function pickCard(say: string, text: RegExp): Click[] {
  const card = (page: Page): Locator =>
    page.getByRole("region", { name: "Stream" }).getByRole("article").filter({ hasText: text }).last();
  return [
    {
      say,
      do: (page) => card(page).getByRole("button", { name: "More" }).click(),
    },
    {
      say: `Click ${bold("Select for a TTP report")}.`,
      do: (page) => page.getByRole("button", { name: /^Select for a TTP report/ }).click(),
    },
  ];
}

interface Technique {
  /** The ATT&CK id. */
  id: string;
  /** Its name, as the search lists it. */
  name: string;
  /** The tactic, where the technique has more than one. */
  tactic?: string;
  /** It is picked from the techniques suggested from the selection, not searched for. */
  suggested?: boolean;
}

/** Report as TTP from the bar over the message box, with the selection, as `t`; the new report opens. */
export function reportAs(t: Technique): Click[] {
  const named = (page: Page): Locator => page.getByRole("dialog", { name: "Report as TTP" });
  const item = (page: Page): Locator => named(page).locator(".tech-item", { hasText: t.id }).first();
  return [
    {
      say: `Click ${bold("Report as TTP")}, in the bar over the message box.`,
      do: (page) =>
        page
          .getByRole("status")
          .filter({ hasText: /selected/ })
          .getByRole("button", { name: /^Report as TTP/ })
          .click(),
    },
    t.suggested
      ? {
          say: `Under ${bold("Suggested from the selection")}, click ${bold(`${t.id} ${t.name}`)}.`,
          do: (page) => item(page).click(),
        }
      : {
          say: `Type ${bold(t.id)} into the search, and click ${bold(`${t.id} ${t.name}`)}.`,
          do: async (page) => {
            await named(page)
              .getByPlaceholder(/^Search technique ID or name/)
              .fill(t.id);
            await item(page).click();
          },
        },
    ...(t.tactic
      ? [
          {
            say: `Set ${bold("Tactic")} to ${bold(t.tactic)}.`,
            do: async (page: Page) => {
              await named(page)
                .getByRole("combobox", { name: "Tactic" })
                .selectOption({ label: t.tactic ?? "" });
            },
          },
        ]
      : []),
    {
      say: `Click ${bold(`Create ${t.id}`)}.`,
      pause: true,
      do: async (page) => {
        await named(page)
          .getByRole("button", { name: `Create ${t.id}` })
          .click();
        await named(page).waitFor({ state: "hidden" });
        await drawer(page).waitFor();
      },
    },
  ];
}

/** The report's step, in the steps view. */
export const toStep = (step: string): Click => ({
  say: `Click ${bold(step)}, in the row of steps at the top of the report.`,
  do: (page) =>
    drawer(page)
      .getByRole("navigation", { name: "Report steps" })
      .getByRole("button", { name: new RegExp(`^${step.replace(".", "\\.")}`) })
      .click(),
});

/** The team's confidence in the report. */
export const confidence = (level: "Low" | "Medium" | "High"): Click => ({
  say: `Under ${bold("Confidence")}, click ${bold(level)}.`,
  do: (page) => drawer(page).getByRole("tablist", { name: "Confidence" }).getByRole("tab", { name: level }).click(),
});

/** A text field of the report written, over what is in it; it saves when the next thing is clicked. */
export const write = (field: string, text: string): Click => ({
  say: `Paste this into ${bold(field)}:`,
  paste: text,
  do: async (page) => {
    const box = drawer(page).getByRole("textbox", { name: field, exact: true });
    await box.fill(text);
    await box.blur();
  },
});

/** A number field of the report. */
export const number = (field: string, value: number): Click => ({
  say: `Type ${bold(String(value))} into ${bold(field)}.`,
  do: async (page) => {
    const box = drawer(page).getByRole("spinbutton", { name: field });
    await box.fill(String(value));
    await box.blur();
  },
});

/** A value typed into an observable field of the report, and added. */
export const fileValue = (field: string, value: string): Click => ({
  say: `Under ${bold(field)}, type this into the box and click ${bold("Add")} with it:`,
  paste: value,
  do: async (page) => {
    const block = drawer(page).locator(".tf-field", { hasText: field }).first();
    await block.getByRole("combobox").fill(value);
    await page
      .getByRole("option", { name: new RegExp(`^Add `) })
      .first()
      .click();
  },
});

/** A system added to a system field of the report, by its name. */
export const addSystem = (field: string, system: string): Click => ({
  say: `Under ${bold(field)}, type ${bold(system)} into the box, and pick it from the list.`,
  do: async (page) => {
    await drawer(page)
      .getByRole("combobox", { name: `Add a ${field.toLowerCase()}` })
      .fill(system);
    await page.getByRole("option").filter({ hasText: system }).first().click();
  },
});

/** A gap of the report waived, after Check has stored the gaps. */
export function waive(gap: string, reason: string): Click[] {
  const row = (page: Page): Locator =>
    drawer(page)
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: new RegExp(`^${gap}`) }) });
  return [
    {
      say: `Click ${bold("Check")}, at the top of the report.`,
      do: async (page) => {
        await drawer(page).getByRole("button", { name: "Check", exact: true }).first().click();
        await page.getByText("Checked against the template").first().waitFor();
        // busy until the report has reloaded with the gaps it stored, which a waiver started earlier would lose
        await drawer(page).getByRole("button", { name: "Check", exact: true, disabled: false }).first().waitFor();
      },
    },
    {
      say: `Beside ${bold(gap)}…, click ${bold("Waive")}.`,
      do: (page) => row(page).getByRole("button", { name: "Waive" }).click(),
    },
    {
      say: "Paste this as the reason, and click **Waive** beside it:",
      paste: reason,
      do: async (page) => {
        await row(page).getByRole("textbox").fill(reason);
        await row(page).getByRole("button", { name: "Waive" }).click();
        await row(page).getByText(`Waived: ${reason}`).waitFor();
      },
    },
  ];
}

/** The report submitted to the Intel cell (by the organization's name for it), from the top of the drawer. */
export const submit: Click = {
  say: `Click ${bold("Submit to Intel cell")}, at the top of the report.`,
  pause: true,
  do: async (page) => {
    const button = drawer(page).getByRole("button", { name: /^Submit to / });
    await button.first().click();
    await button.first().waitFor({ state: "hidden" });
  },
};

/** The report's drawer closed. */
export const closeReport: Click = {
  say: `Close the report with ${bold("×")}, at its top right.`,
  do: async (page) => {
    await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
    await drawer(page).waitFor({ state: "hidden" });
  },
};
