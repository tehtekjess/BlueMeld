// The coach tour's panel: a box over the app that says which test is running, what was staged, the question,
// and how the coach answered, and that waits for a click before the tour goes on. Built from text nodes only,
// so nothing in a question or an answer is read as markup.
/// <reference lib="dom" />
import type { Page } from "@playwright/test";

export interface PanelView {
  /** "Test 3 of 16". */
  step: string;
  part: string;
  title: string;
  /** Short facts in pills: the level, who answers. */
  chips: string[];
  /** Labelled paragraphs: what was staged, the question, what to look for, how it went. */
  rows: [label: string, text: string][];
  /** A button to go on; without one the panel only shows (the tour is busy). */
  button?: string;
}

const PANEL_ID = "coach-tour-panel";

/** With TOUR_AUTO set (a check that the tour runs), each pause goes on by itself after this long. */
const AUTO_PAUSE_MS = 1500;

/** Show the panel; with a button, wait until it is clicked (or, with TOUR_AUTO, a moment). */
export async function panel(page: Page, view: PanelView): Promise<void> {
  const shown = show(page, view);
  if (view.button && process.env.TOUR_AUTO) {
    await page.waitForTimeout(AUTO_PAUSE_MS);
    await page.locator(`#${PANEL_ID} button`).click();
  }
  await shown;
}

async function show(page: Page, view: PanelView): Promise<void> {
  await page.evaluate(
    ([id, v]) =>
      new Promise<void>((resolve) => {
        const old = document.getElementById(id);
        if (old) old.remove();
        const box = document.createElement("aside");
        box.id = id;
        Object.assign(box.style, {
          position: "fixed",
          top: "64px",
          right: "16px",
          zIndex: "2147483647",
          width: "400px",
          maxHeight: "calc(100vh - 96px)",
          overflowY: "auto",
          padding: "16px 18px",
          borderRadius: "12px",
          background: "#14202b",
          color: "#e8eef4",
          font: "14px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif",
          boxShadow: "0 12px 40px rgba(0, 0, 0, 0.35)",
          border: "1px solid #2c4256",
        });
        const add = (tag: string, text: string, style: Partial<CSSStyleDeclaration>): HTMLElement => {
          const el = document.createElement(tag);
          el.textContent = text;
          Object.assign(el.style, style);
          box.appendChild(el);
          return el;
        };
        add("div", `Coach tour · ${v.step}`, { fontSize: "12px", letterSpacing: "0.06em", color: "#7fc7dc" });
        add("div", v.part, { fontSize: "12px", color: "#9fb2c3", marginBottom: "6px" });
        add("div", v.title, { fontSize: "17px", fontWeight: "650", marginBottom: "8px" });
        const chips = add("div", "", { display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "10px" });
        for (const c of v.chips) {
          const chip = document.createElement("span");
          chip.textContent = c;
          Object.assign(chip.style, {
            padding: "1px 9px",
            borderRadius: "999px",
            background: "#22394c",
            color: "#cfe3ef",
            fontSize: "12px",
          });
          chips.appendChild(chip);
        }
        for (const [label, text] of v.rows) {
          add("div", label, {
            fontSize: "11px",
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            color: "#9fb2c3",
          });
          add("div", text, { marginBottom: "9px", whiteSpace: "pre-wrap" });
        }
        document.body.appendChild(box);
        if (!v.button) {
          resolve();
          return;
        }
        const go = add("button", v.button, {
          marginTop: "4px",
          padding: "8px 14px",
          border: "0",
          borderRadius: "8px",
          background: "#2f8fb0",
          color: "#ffffff",
          font: "600 14px system-ui, sans-serif",
          cursor: "pointer",
        });
        go.focus();
        go.addEventListener("click", () => {
          go.textContent = "…";
          resolve();
        });
      }),
    [PANEL_ID, view] as const,
  );
}

/** Outline a card on the board, scrolled into view. */
export async function spotlight(page: Page, cardId: string): Promise<void> {
  const card = page.locator(`[data-card-id="${cardId}"]`);
  await card.scrollIntoViewIfNeeded();
  await card.evaluate((el) => {
    Object.assign((el as HTMLElement).style, { outline: "3px solid #2f8fb0", outlineOffset: "3px" });
  });
}
