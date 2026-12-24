// What is clicked, chosen and pasted in a step, each thing written once. The control window shows it to a person in
// words, with what to paste, and Playwright does the same thing, so the words can't fall behind the screens.
import type { Locator, Page } from "@playwright/test";
import type { Evidence } from "./evidence";

/** One thing to do. */
export interface Click {
  /** In words; a name on the screen stands between ** marks. */
  say: string;
  /** What to paste there. */
  paste?: string;
  /** The values it is about, each listed whole under it. */
  values?: readonly string[];
  /** Where a step has several parts, the title of the part this starts. */
  heading?: string;
  /** Someone watching gets a moment to read the screen first. */
  pause?: boolean;
  /** It opens a page: the next thing waits until it is drawn. */
  opens?: boolean;
  do: (page: Page) => Promise<void>;
}

export interface Picks {
  /** Leave the search out: there was none. */
  noSearch?: boolean;
  /** Values to leave untagged. */
  leave?: readonly string[];
  /** Values that point to the attacker: flagged as IOCs. */
  ioc?: readonly string[];
  /** Untick the events suggested from the text. */
  noEvents?: boolean;
}

export interface NewEvent {
  /** When, in UTC, as a log writes it: `2026-06-15T08:41:19Z`. */
  at: string;
  /** What happened, as the form names it. */
  kind: string;
  source?: string;
  target: string;
  text: string;
}

/** The name of the picker for an event's other end. */
const TARGET = "Target (or the system where it happened)";

/** The dialog over the page; a drawer (a report, Peek) may be open beside it, and is a dialog too. */
export const dialog = (page: Page): Locator => page.locator('[role="dialog"][aria-modal="true"]');
export const side = (page: Page): Locator => page.getByLabel("Investigation details");
export const bold = (name: string): string => `**${name}**`;
const these = (values: readonly string[]): string => (values.length === 1 ? "this value" : "these values");

/** Paste into a field of the open dialog. */
export const paste = (label: string, text: string): Click => ({
  say: `Paste this into ${bold(label)}:`,
  paste: text,
  do: (page) => dialog(page).getByLabel(label).fill(text),
});

/** Choose an option of a field of the open dialog. */
export const choose = (label: string, option: string): Click => ({
  say: `Set ${bold(label)} to ${bold(option)}.`,
  do: async (page) => {
    await dialog(page).getByLabel(label).selectOption({ label: option });
  },
});

/** The dialog's own button that ends it, once it has closed. */
export const finish = (button: string, then?: (page: Page) => Promise<unknown>): Click => ({
  say: `Click ${bold(button)}.`,
  pause: true,
  do: async (page) => {
    const done = then?.(page);
    await dialog(page).getByRole("button", { name: button }).click();
    await dialog(page).waitFor({ state: "hidden" });
    await done;
  },
});

/** Pick a system in the open dialog's picker. */
const pickSystem = (label: string, value: string): Click => ({
  say: `Type ${bold(value)} into ${bold(label)}, and pick it from the list.`,
  do: async (page) => {
    await dialog(page).getByRole("combobox", { name: label }).fill(value);
    await dialog(page).getByRole("option").filter({ hasText: value }).first().click();
  },
});

/** A value's row in the review of Add findings. */
function rowOf(page: Page, value: string): Locator {
  const values = dialog(page).getByRole("region", { name: "Values to tag" });
  return values.getByRole("listitem").filter({ has: page.getByText(value, { exact: true }) });
}

const untick = (values: readonly string[]): Click => ({
  say: `Untick ${these(values)}:`,
  values,
  do: async (page) => {
    for (const value of values) await rowOf(page, value).getByRole("checkbox").first().uncheck();
  },
});

const flag = (values: readonly string[]): Click => ({
  say: `Tick the ${bold("IOC")} box, at the right, of ${these(values)}:`,
  values,
  do: async (page) => {
    for (const value of values) await rowOf(page, value).getByRole("switch").check();
  },
});

const untickEvents: Click = {
  say: `Scroll down to ${bold("Events")} and untick every one.`,
  do: async (page) => {
    for (const box of await dialog(page).getByRole("region", { name: "Events to make" }).getByRole("checkbox").all())
      await box.uncheck();
  },
};

/** The board shows what was saved. */
const cardsReloaded = (page: Page): Promise<unknown> =>
  page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith("/cards"));

/** A new investigation, from the team's investigations. */
export function newInvestigation(title: string): Click[] {
  return [
    {
      say: `Click ${bold("New investigation")}, at the top right.`,
      do: (page) => page.getByRole("button", { name: "New investigation" }).first().click(),
    },
    paste("Title", title),
    { ...finish("Create", (page) => page.waitForURL(/\/i\/inv_/)), opens: true },
  ];
}

/** Add findings: the evidence with where it was found, what BlueMeld reads in it, and the save. */
export function addFindings({ source, search, text }: Evidence, picks: Picks = {}): Click[] {
  return [
    {
      say: `Click the blue ${bold("Add findings")} button, under the message box at the bottom.`,
      do: (page) =>
        page.getByRole("region", { name: "Stream" }).getByRole("button", { name: "Add findings" }).last().click(),
    },
    choose("Where did you find this?", source),
    ...(picks.noSearch ? [] : [paste("The search or command you ran", search)]),
    paste("What you found", text),
    {
      say: `Click ${bold("Review")}.`,
      pause: true,
      do: async (page) => {
        await dialog(page).getByRole("button", { name: "Review" }).click();
        await dialog(page).getByRole("region", { name: "Values to tag" }).waitFor();
      },
    },
    ...(picks.leave ? [untick(picks.leave)] : []),
    ...(picks.ioc ? [flag(picks.ioc)] : []),
    ...(picks.noEvents ? [untickEvents] : []),
    finish("Save to board", cardsReloaded),
  ];
}

/** An event made by hand, with the newest evidence behind it. */
export function addEvent(e: NewEvent): Click[] {
  return [
    openTab("Events"),
    {
      say: `Click ${bold("Event")}, at the top of that tab.`,
      // its key shows beside it with advanced tools on; the first, as an empty tab's explanation has an "Event" too
      do: (page) =>
        side(page)
          .getByRole("button", { name: /^Event( E)?$/ })
          .first()
          .click(),
    },
    {
      ...paste("When (UTC)", e.at),
      do: (page) => dialog(page).getByLabel("When (UTC)").fill(e.at.replace("Z", "")), // Playwright sets the field itself
    },
    choose("What happened", e.kind),
    ...(e.source ? [pickSystem("Source", e.source)] : []),
    pickSystem(TARGET, e.target),
    paste("Analyst description", e.text),
    {
      say: `Under ${bold("Evidence")}, tick the last one.`,
      do: (page) => dialog(page).getByRole("group", { name: "Evidence" }).getByRole("checkbox").last().check(),
    },
    finish("Add event"),
  ];
}

/** An event on the Events tab changed to another kind. `row`: what its line there says. */
export function changeKind(say: string, row: RegExp, kind: string): Click[] {
  return [
    openTab("Events"),
    {
      say,
      do: (page) =>
        side(page).getByRole("listitem").filter({ hasText: row }).getByRole("button", { name: "Edit" }).click(),
    },
    choose("What happened", kind),
    finish("Save"),
  ];
}

/** The board's first hypothesis. */
export function setHypothesis(text: string): Click[] {
  return [
    {
      say: `Click ${bold("Set your hypothesis")}, at the top right.`,
      do: (page) => page.getByLabel("What's next").getByRole("button", { name: "Set your hypothesis" }).click(),
    },
    { say: "Paste this into the box:", paste: text, do: (page) => dialog(page).getByRole("textbox").fill(text) },
    finish("Record hypothesis"),
  ];
}

/** A tab of the board's side pane, on the strip or, where the strip is too narrow for it, under More (whose name lists
 * the tabs under it); the mouse moves off it, so no explanation covers what is under it. */
export const openTab = (tab: string): Click => ({
  say: `Open the ${bold(tab)} tab, on the right (under ${bold("More")} if it isn't shown).`,
  do: async (page) => {
    const name = new RegExp(`^${tab}`);
    const shown = side(page).getByRole("tab", { name });
    const more = side(page).getByRole("button", { name: new RegExp(`^More tabs: .*\\b${tab}\\b`) });
    await shown.or(more).first().waitFor();
    if (await shown.isVisible()) await shown.click();
    else {
      await more.click();
      await side(page).locator(".menu").getByRole("button", { name }).click();
    }
    await page.mouse.move(0, 0);
  },
});

/** The clicks of one part of a longer step, under a title of its own. */
export function part(heading: string, clicks: readonly Click[]): Click[] {
  return clicks.map((c, i) => (i ? c : { ...c, heading }));
}
