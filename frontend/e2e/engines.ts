// The browser engines the suite runs in (playwright.config.ts projects), and how much slower than Chromium
// each runs it. Playwright's Firefox and WebKit builds are several times slower, on Windows most of all, so
// every timeout in the suite scales by the engine's factor: a slow engine gets more time, never a fixed wait.
export const ENGINES = ["chromium", "firefox", "webkit"] as const;
export type Engine = (typeof ENGINES)[number];

export const SLOWDOWN: Readonly<Record<Engine, number>> = { chromium: 1, firefox: 4, webkit: 4 };

/** The factor for a browser name (1 when unknown). */
export function slowdownOf(browserName: string | undefined): number {
  return (ENGINES as readonly string[]).includes(browserName ?? "") ? SLOWDOWN[browserName as Engine] : 1;
}
