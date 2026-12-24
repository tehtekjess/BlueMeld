// A value tagged by hand: selected in a card's text with the mouse, and given its type from the tag menu.
import { expect, type Locator, type Page } from "@playwright/test";
import { bold, type Click } from "./clicks";

/** How long the stream may take to come to rest, with the newest cards in it. */
const AT_REST_MS = 10_000;

/** Drag over `text`, where it first stands in the card, as a hand does; answers what that selected. */
async function dragOver(page: Page, card: Locator, text: string): Promise<string | undefined> {
  const box = await card.evaluate((el, wanted) => {
    const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const start = node.textContent?.indexOf(wanted) ?? -1;
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + wanted.length);
      node.parentElement?.scrollIntoView({ block: "center" });
      const { left, right, top, height } = range.getBoundingClientRect();
      return { left, right, middle: top + height / 2 };
    }
    throw new Error(`The card doesn't say ${wanted}`);
  }, text);
  await page.mouse.move(box.left + 1, box.middle);
  await page.mouse.down();
  await page.mouse.move(box.right - 1, box.middle, { steps: 5 });
  await page.mouse.up();
  return page.evaluate(() => window.getSelection()?.toString());
}

/** `text`, in the newest card of the stream that says `card`, tagged as `type`. `where` tells a person which card. */
export function tagText(where: string, card: RegExp, text: string, type: string): Click[] {
  return [
    {
      say: `In the stream, ${where}, drag over ${bold(text)} to select it, and click ${bold("Tag")} beside it.`,
      do: async (page) => {
        const cards = page.getByRole("region", { name: "Stream" }).getByRole("article").filter({ hasText: card });
        // a card that arrives meanwhile moves the text away from under the mouse
        await expect(async () => expect(await dragOver(page, cards.last(), text)).toBe(text)).toPass({
          timeout: AT_REST_MS,
        });
        await page.getByTitle("Tag the selection (I)").click();
      },
    },
    {
      say: `In the menu that opens, click ${bold(type)}.`,
      pause: true,
      do: async (page) => {
        const menu = page.getByRole("dialog", { name: "Tag as an observable" });
        await menu.getByRole("option").filter({ hasText: type }).first().click();
        await menu.waitFor({ state: "hidden" });
      },
    },
  ];
}
