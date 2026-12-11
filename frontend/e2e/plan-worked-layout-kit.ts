// What the layout specs of a plan's technical questions worked in investigations share (plan-worked-layout.spec.ts, SPEC
// 2.21): the checks that only a browser with the real stylesheets can make, and the long words they are made with. The
// journeys' helpers are in plan-worked-kit.ts. The callbacks passed to page.evaluate run in the browser, so they need the
// DOM types.
/// <reference lib="dom" />
import type { Locator, Page } from "@playwright/test";
import { onScreen, type Person } from "./plan-kit";
import { insideProblems } from "./plan-links-kit";
import { layoutProblems } from "./widths";

// ---- layout ----

/** What a row's worked-in and cited-cards parts must hold at the width the page is now: nothing sideways, the menu's
 * button and the link side by side inside the row, and the cards' link and its button inside the result's cell. */
export async function workedProblems(page: Page): Promise<string[]> {
  const found = [...(await layoutProblems(page))];
  found.push(
    ...(await page.evaluate(() => {
      const box = document.querySelector<HTMLElement>(".plan-tech");
      if (!box) return ["the grid is not drawn"];
      const edge = box.getBoundingClientRect().right + 1;
      const runsOut = (e: HTMLElement): boolean =>
        e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible";
      const problemsOf = (part: HTMLElement, sel: string): string[] => {
        const cell = part.closest<HTMLElement>(".plan-tech-qbody, .plan-tech-result");
        const room = (cell ?? box).getBoundingClientRect().right + 1;
        return [part, ...Array.from(part.querySelectorAll<HTMLElement>("*"))]
          .filter((e) => {
            const r = e.getBoundingClientRect();
            return r.width > 0 && (r.right > room || r.right > edge || runsOut(e));
          })
          .map((e) => `${e.tagName.toLowerCase()}.${e.className} in ${sel} runs out of its cell`);
      };
      return [".plan-tech-worked", ".plan-tech-cites"]
        .flatMap((sel) => Array.from(box.querySelectorAll<HTMLElement>(sel)).flatMap((part) => problemsOf(part, sel)))
        .slice(0, 5);
    })),
  );
  return found;
}

/** The panel of the question's investigations holds what is in it: every link on one line, cut with an ellipsis if need
 * be, and the panel's right edge keeps what is inside it. */
export async function panelProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const panel = document.querySelector<HTMLElement>(".plan-question-worked");
    if (!panel) return ["the investigations panel is not drawn"];
    const edge = panel.getBoundingClientRect().right + 1;
    for (const link of Array.from(panel.querySelectorAll<HTMLElement>(".plan-question-links a"))) {
      const r = link.getBoundingClientRect();
      if (r.right > edge) out.push("a link runs out of the investigations panel");
      const lineHeight = parseFloat(getComputedStyle(link).lineHeight);
      const ONE_AND_A_HALF = 1.5;
      if (r.height > lineHeight * ONE_AND_A_HALF) out.push("a link of the investigations panel wraps");
    }
    for (const e of Array.from(panel.querySelectorAll<HTMLElement>("*"))) {
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.right > edge) out.push(`${e.tagName.toLowerCase()}.${e.className} is outside its panel`);
    }
    return out.slice(0, 5);
  });
}

/** What each technical question an investigation works shows in its Summary, at the width the page is now: its number, its
 * words (two lines at most, every letter in their box) and where it stands side by side, inside the section. */
export async function rowsHereProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const section = document.querySelector("#board-plan");
    if (!section) return ["the Plan section is missing"];
    const edge = section.getBoundingClientRect().right + 1;
    const TWO_LINES = 2;
    const SLACK_PX = 2;
    const problemsOf = (li: HTMLElement): string[] => {
      const words = li.querySelector<HTMLElement>(".plan-served-row-words");
      const badge = li.querySelector<HTMLElement>(".badge");
      if (!words || !badge) return ["a technical question of the Summary has no words or no place"];
      const [w, b] = [words.getBoundingClientRect(), badge.getBoundingClientRect()];
      return [
        b.left < w.right - 1 && "a technical question's place overlaps its words",
        (b.right > edge || li.getBoundingClientRect().right > edge) && "a technical question runs out of its section",
        w.height > parseFloat(getComputedStyle(words).lineHeight) * TWO_LINES + SLACK_PX &&
          "a technical question's words take more than two lines",
        words.scrollWidth > words.clientWidth + 1 && "a technical question's words run out of their box",
      ].filter((p) => typeof p === "string");
    };
    const lines = Array.from(section.querySelectorAll<HTMLElement>(".plan-served-rows li")).flatMap(problemsOf);
    const more = Array.from(section.querySelectorAll<HTMLElement>(".plan-served-rows .plan-link-button"))
      .filter((button) => button.getBoundingClientRect().right > edge)
      .map(() => "'and N more' is outside the section");
    return [...lines, ...more].slice(0, 5);
  });
}

/** Each of `patterns` that is in `target`'s text stays on one line: a part of a line, such as "2 TTP reports", is never
 * broken in the middle. */
export async function partsStayWhole(target: Locator, patterns: readonly RegExp[]): Promise<string[]> {
  return target.evaluate(
    (el, sources) => {
      const out: string[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        for (const source of sources) {
          for (const m of text.matchAll(new RegExp(source, "g"))) {
            const range = document.createRange();
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            const tops = new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top)));
            if (tops.size > 1) out.push(`"${m[0]}" is broken over lines`);
          }
        }
      }
      return out;
    },
    patterns.map((p) => p.source),
  );
}

/** A requirement's dialog at the width the page is now: nothing sideways, nothing cut off in it, and the dialog and its
 * Close in the window. */
export async function requirementDialogProblems(page: Page, dialog: Locator): Promise<string[]> {
  return [
    ...(await layoutProblems(page)),
    ...(await insideProblems(page, ".modal")),
    ...(await onScreen(dialog, "the dialog")),
    ...(await onScreen(dialog.locator(".modal-foot").getByRole("button", { name: "Close", exact: true }), "Close")),
  ];
}

/** The menu that is open stays inside the window, with each of its items inside it. */
export async function menuProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>(".menu");
    if (!menu) return ["the menu is not open"];
    const out: string[] = [];
    const r = menu.getBoundingClientRect();
    if (r.left < 0 || r.right > innerWidth + 1) out.push("the menu leaves the window");
    for (const item of Array.from(menu.querySelectorAll<HTMLElement>("button"))) {
      const i = item.getBoundingClientRect();
      if (i.right > r.right + 1 || i.left < r.left - 1) out.push("an item of the menu runs out of it");
    }
    return out.slice(0, 5);
  });
}

// ---- what to make them with ----

/** Techniques for the TTP reports a board is given, one each. */
const TECHNIQUES = ["T1071.001", "T1059.001", "T1566.001", "T1078", "T1021.001", "T1105", "T1047", "T1053.005"];

/** TTP reports on a board, from one of its cards, as `who`. */
export async function reportTtps(who: Person, board: string, card: string, count: number): Promise<void> {
  for (const attack_id of TECHNIQUES.slice(0, count))
    await who.send("POST", `/investigations/${board}/ttp-reports`, { attack_id, card_ids: [card] });
}

/** Something to say in a card or a question: now and then a long sentence, or an unbroken string; the number makes it its own. */
export function wordy(i: number, long: string, unbroken: string): string {
  const LONG_EVERY = 10;
  const UNBROKEN_EVERY = 7;
  if (i % LONG_EVERY === 0) return `${long} (${i})`;
  if (i % UNBROKEN_EVERY === 0) return `${unbroken} (${i})`;
  return `Card ${i}: svc_backup wrote archive${i}.7z to FS-02`;
}
