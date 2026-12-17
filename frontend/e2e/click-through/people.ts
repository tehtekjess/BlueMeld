// The story's people, each signed in to a window of their own, as the control window brings them forward.
import type { Browser, BrowserContext, CDPSession, Page } from "@playwright/test";
import { slowdownOf } from "../engines";
import { Watcher } from "../fixtures";
import { sendFrom, type Send } from "../plan-kit";
import type { Story } from "./story";

/** Where a window goes on the screen, in pixels. */
export interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Person {
  who: string;
  page: Page;
  watcher: Watcher;
  send: Send;
  get: <T>(url: string) => Promise<T>;
}

/** Put a window where `bounds` says (Chromium only, which is what the click-through opens). */
export async function place(page: Page, bounds: Bounds): Promise<void> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const { windowId } = await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { ...bounds, windowState: "normal" } });
  await cdp.detach();
}

const HEADLESS_VIEWPORT = { width: 1440, height: 900 };
/** A control that isn't there in this long (as Chromium needs it) isn't coming: the step can't be done as written, and
 * the person is told so instead of waiting. */
const ACTION_MS = 15_000;

export class People {
  private readonly known = new Map<string, { context: BrowserContext; person: Person }>();

  /** `bounds`: where each window goes; left out when there is no screen. */
  constructor(
    private readonly browser: Browser,
    private readonly baseURL: string,
    private readonly story: Story,
    private readonly bounds?: Bounds,
  ) {}

  /** The person, signed in, with their window in front. A window that was closed is opened again. */
  async get(who: string): Promise<Person> {
    const known = this.known.get(who) ?? { context: await this.signIn(who), person: undefined };
    let { person } = known;
    if (!person || person.page.isClosed()) person = await this.open(who, known.context);
    this.known.set(who, { context: known.context, person });
    await person.page.bringToFront();
    return person;
  }

  /** Everyone signed in so far. */
  all(): Person[] {
    return [...this.known.values()].map((k) => k.person);
  }

  async close(): Promise<void> {
    await Promise.all([...this.known.values()].map((k) => k.context.close()));
    this.known.clear();
  }

  private async signIn(who: string): Promise<BrowserContext> {
    const member = this.story.cast[who];
    if (!member) throw new Error(`${who} is not in the cast of ${this.story.id}`);
    const context = await this.browser.newContext({
      baseURL: this.baseURL,
      viewport: this.bounds ? null : HEADLESS_VIEWPORT, // null: the page is as large as its window
    });
    const slowdown = slowdownOf(this.browser.browserType().name());
    context.setDefaultTimeout(ACTION_MS * slowdown);
    context.setDefaultNavigationTimeout(ACTION_MS * slowdown);
    const data = { email: member.email, password: this.story.password };
    const r = await context.request.post("/v1/auth/login", { data });
    if (!r.ok()) throw new Error(`Could not sign in as ${member.email}: ${r.status()} ${await r.text()}`);
    return context;
  }

  private async open(who: string, context: BrowserContext): Promise<Person> {
    const page = await context.newPage();
    if (this.bounds) await place(page, this.bounds);
    const get = async <T>(url: string): Promise<T> => {
      const r = await context.request.get(`/v1${url}`);
      if (!r.ok()) throw new Error(`GET ${url}: ${r.status()} ${await r.text()}`);
      return (await r.json()) as T;
    };
    return { who, page, watcher: new Watcher(page), send: await sendFrom(context), get };
  }
}
