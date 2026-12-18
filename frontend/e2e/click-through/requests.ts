// What is clicked to ask for help from a board: a question to the Gold team, and an action request (a block, a lockout)
// that the Intel cell endorses, Management approves and an executor carries out.
import type { Locator, Page } from "@playwright/test";
import { bold, choose, finish, paste, type Click } from "./clicks";

/** One of the quick actions on the board's left edge, by its name. */
const quick = (name: string): Click => ({
  say: `Click ${bold(name)}, on the board's left edge (hover the icons to see their names).`,
  do: (page) => page.getByLabel(name, { exact: true }).click(), // named by aria-label, unlike a tab's own button
});

/** A question to the Gold team about a platform, from the board. */
export function askGold(platform: string, question: string): Click[] {
  return [quick("Ask Gold team"), choose("Platform", platform), paste("Question", question), finish("Send")];
}

export interface ActionRequest {
  /** The action, as the catalog names it. */
  action: string;
  /** What it is done to: one of the board's observables by its value, or a system by name. */
  target: { observable: string } | { system: string };
  scope: string;
  justification: string;
  /** The evidence ticked, by the start of its label (`E5`). */
  evidence: readonly string[];
}

const form = (page: Page): Locator => page.getByRole("dialog", { name: "Request action" });

function target(t: ActionRequest["target"]): Click[] {
  if ("observable" in t)
    return [
      {
        say: `Under ${bold("Target")}, choose ${bold("An observable")}, then pick ${bold(t.observable)} from the list.`,
        do: async (page) => {
          await form(page).getByRole("tablist", { name: "Target" }).getByRole("tab", { name: "An observable" }).click();
          const list = form(page).getByRole("combobox", { name: "Target" });
          const option = list.locator("option").filter({ hasText: `${t.observable} (` }); // then its type's name
          await list.selectOption((await option.first().getAttribute("value")) ?? "");
        },
      },
    ];
  return [
    {
      say: `Under ${bold("Target")}, choose ${bold("A system")}, type ${bold(t.system)}, and pick it from the list.`,
      do: async (page) => {
        await form(page).getByRole("tablist", { name: "Target" }).getByRole("tab", { name: "A system" }).click();
        await form(page).getByRole("combobox", { name: "Target" }).fill(t.system);
        await page.getByRole("option").filter({ hasText: t.system }).first().click();
      },
    },
  ];
}

/** An action request raised from the board. */
export function requestAction(r: ActionRequest): Click[] {
  return [
    quick("Request action"),
    choose("Action", r.action),
    ...target(r.target),
    paste("Scope", r.scope),
    paste("Justification", r.justification),
    {
      say: `Under ${bold("Evidence")}, tick ${r.evidence.map(bold).join(" and ")}.`,
      do: async (page) => {
        const group = form(page).getByRole("group", { name: "Evidence" });
        for (const e of r.evidence) await group.getByRole("checkbox", { name: new RegExp(`^${e} `) }).check();
      },
    },
    finish("Raise request"),
  ];
}
