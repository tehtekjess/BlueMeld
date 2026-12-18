// What is clicked between one board and another: an overlap looked at without leaving, and two boards made one.
import type { Locator, Page } from "@playwright/test";
import { bold, dialog, paste, type Click } from "./clicks";

const stream = (page: Page): Locator => page.getByRole("region", { name: "Stream" });
const overlapLine = (other: number): string => bold(`This board overlaps #${other}`);
const WHY = "Why these are one investigation (optional, recorded on both boards)";

/** A look at what this board shares with board `other`, from the line that says they overlap, and back. */
export function peek(other: number): Click[] {
  const drawer = (page: Page): Locator => page.getByRole("dialog", { name: "Peek at an adjacent board" });
  return [
    {
      say: `In the stream, on the line ${overlapLine(other)}…, click ${bold("Peek")}.`,
      do: async (page) => {
        await stream(page).getByRole("button", { name: "Peek" }).click();
        await drawer(page).getByText("Their events on the shared systems").waitFor();
      },
    },
    {
      say: `Read what #${other} has on the shared values, then close it with ${bold("×")} at its top right.`,
      pause: true,
      do: async (page) => {
        await drawer(page).getByRole("button", { name: "Close" }).click();
        await drawer(page).waitFor({ state: "hidden" });
      },
    },
  ];
}

/** This board folded into board `into`, from the line that says they overlap; the person lands on `into`. */
export function consolidateInto(into: number, why: string): Click[] {
  return [
    {
      say: `In the stream, on the line ${overlapLine(into)}…, click ${bold("Consolidate")}.`,
      do: (page) => stream(page).getByRole("button", { name: "Consolidate" }).click(),
    },
    {
      say: `Choose ${bold(`This board into #${into}`)}.`,
      do: (page) =>
        dialog(page)
          .getByRole("tab", { name: `This board into #${into}` })
          .click(),
    },
    {
      ...paste(WHY, why),
      do: (page) => dialog(page).getByRole("textbox", { name: WHY }).fill(why), // named by its placeholder
    },
    {
      say: `Click ${bold("Consolidate")}.`,
      pause: true,
      do: async (page) => {
        await dialog(page).getByRole("button", { name: "Consolidate" }).click();
        await page.getByRole("dialog", { name: "Consolidated" }).waitFor();
      },
    },
    {
      say: `Click ${bold("Open the surviving board")}.`,
      opens: true,
      do: async (page) => {
        const from = page.url();
        await dialog(page).getByRole("button", { name: "Open the surviving board" }).click();
        await page.waitForURL((url) => url.href !== from);
      },
    },
  ];
}

/** This board linked to board `other` from the board's ⋯ menu, as related or as the same campaign. */
export function linkTo(other: number, relation: "Related" | "Same campaign", why: string): Click[] {
  const named = (page: Page): Locator => page.getByRole("dialog", { name: "Link another investigation" });
  return [
    {
      say: `Open the ${bold("⋯")} menu at the top right of the board, and click ${bold("Link investigation")}.`,
      do: async (page) => {
        await page.getByRole("button", { name: "More", exact: true }).first().click(); // the board's, before any card's
        await page.getByRole("button", { name: "Link investigation", exact: true }).first().click();
        await named(page).waitFor();
      },
    },
    {
      say: `Choose ${bold(relation)}.`,
      do: (page) => named(page).getByRole("tab", { name: relation }).click(),
    },
    {
      say: `In the list, click ${bold(`#${other}`)}.`,
      do: (page) =>
        named(page)
          .getByRole("button", { name: new RegExp(`^#${other} `) })
          .click(),
    },
    {
      ...paste("Why (optional)", why),
      do: (page) => named(page).getByRole("textbox", { name: "Why (optional)" }).fill(why),
    },
    {
      say: `Click ${bold("Link")}.`,
      pause: true,
      do: async (page) => {
        await named(page).getByRole("button", { name: "Link", exact: true }).click();
        await named(page).waitFor({ state: "hidden" });
      },
    },
  ];
}

/** The team's mind map, from the top of any of its pages. */
export const mindMap: Click = {
  say: `Click ${bold("Investigations")} at the top, then ${bold("Mind map")} (under ${bold("More views")} if it isn't shown).`,
  opens: true,
  do: async (page) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Investigations" }).click();
    const tab = page.getByRole("tab", { name: "Mind map" });
    const more = page.getByRole("button", { name: "More views" });
    await tab.or(more).first().waitFor();
    if (await tab.isVisible()) await tab.click();
    else {
      await more.click();
      await page.getByRole("button", { name: "Mind map" }).click();
    }
    await page.getByRole("group", { name: /^Link chart/ }).waitFor();
  },
};

/** On the mind map: the only unnamed group named as a campaign, with the team's own theory of it. */
export function nameCampaign(name: string, theory: string): Click[] {
  const panel = (page: Page): Locator => page.getByRole("complementary", { name: "Details" });
  return [
    {
      say: `On the chart, click the label ${bold("Unnamed group: name it")}.`,
      do: (page) => page.getByRole("button", { name: /^Unnamed group: name it/ }).click(),
    },
    {
      ...paste("Campaign name", name),
      do: (page) => panel(page).getByRole("textbox", { name: "Campaign name" }).fill(name),
    },
    {
      say: `Click ${bold("Name it and draft a theory")}.`,
      pause: true,
      do: async (page) => {
        await panel(page).getByRole("button", { name: "Name it and draft a theory" }).click();
        await panel(page).getByRole("heading", { name }).waitFor();
      },
    },
    {
      say: `Under ${bold("What we think is happening")}, choose ${bold("Our theory")}.`,
      do: (page) => panel(page).getByRole("tab", { name: "Our theory" }).click(),
    },
    {
      say: "Replace what is in the box with this:",
      paste: theory,
      do: async (page) => {
        await panel(page).getByPlaceholder("What do you think is happening?", { exact: false }).fill(theory);
        await panel(page)
          .getByText(/Our theory · saved/)
          .waitFor();
      },
    },
  ];
}
