// The control window: beside BlueMeld's own, it says what each step was for, what to look at and what was checked, and
// waits for the person's answer. `control.html` draws it.
// The callback passed to page.evaluate runs in the browser, so it needs the DOM types.
/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import type { Click } from "./clicks";
import type { Found } from "./story";

export type Mode = "hand" | "watch";
export type Verdict = "right" | "problem" | "skipped";

export interface Head {
  title: string;
  /** "Step 3 of 10 · CIT-03". */
  sub: string;
  /** How far along the chapter is, from 0 to 1. */
  share?: number;
}

export interface ChapterLine {
  id: string;
  title: string;
  minutes: number;
  total: number;
  judged: number;
  problems: number;
}

/** One instruction, as the control window lists it (`Click`, without what Playwright does). */
export type Instruction = Pick<Click, "say" | "paste" | "values" | "heading">;

export type View =
  | { kind: "start"; story: string; chapters: ChapterLine[]; next?: { id: string; goal: string } }
  | ({ kind: "busy"; doing: string } & Head)
  | ({
      kind: "result";
      who: string;
      goal: string;
      /** What Playwright did; left out when the person did it. */
      did?: string;
      look: readonly string[];
      ask?: string;
      found: readonly Found[];
      /** What went wrong while doing it: it couldn't be done, or a page reported an error. */
      trouble?: string;
      last: boolean;
    } & Head)
  | ({
      kind: "goal";
      who: string;
      goal: string;
      clicks: readonly Instruction[];
      /** The last check's answers; left out before the first one. */
      found?: readonly Found[];
    } & Head)
  | ({ kind: "end"; right: number; skipped: number; problems: readonly string[]; saved: string } & Head);

export type Answer =
  | { do: "start"; from: string; mode: Mode }
  | { do: "judge"; verdict: Verdict; note?: string }
  | { do: "check" | "show" | "quit" };

/** What control.html offers this file. */
interface ControlWindow {
  draw: (view: View) => void;
}

const QUIT: Answer = { do: "quit" };

export class Control {
  private waiting: ((a: Answer) => void) | undefined;

  private constructor(private readonly page: Page) {}

  static async open(page: Page): Promise<Control> {
    const control = new Control(page);
    await page.exposeFunction("answer", (a: Answer) => control.waiting?.(a));
    page.on("close", () => control.waiting?.(QUIT)); // closing the window stops the run
    await page.setContent(readFileSync(path.join(import.meta.dirname, "control.html"), "utf8"));
    return control;
  }

  /** Show something that needs no answer. */
  async show(view: View): Promise<void> {
    if (this.page.isClosed()) return;
    await this.page.evaluate((v) => (window as unknown as ControlWindow).draw(v), view);
  }

  /** Show something and wait for the answer; a closed window's is to stop. */
  async ask(view: View): Promise<Answer> {
    if (this.page.isClosed()) return QUIT;
    const answer = new Promise<Answer>((resolve) => {
      this.waiting = resolve;
    });
    await this.show(view);
    return answer;
  }
}
