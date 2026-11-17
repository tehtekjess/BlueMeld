import { afterEach, describe, expect, it, vi } from "vitest";
import { applyStoredTheme, applyTheme, isDark, storedTheme } from "./theme";

const KEY = "bluemeld.theme";
const root = document.documentElement;

/** Make this browser's storage refuse access (private mode, blocked cookies). */
function blockStorage() {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("denied", "SecurityError");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("denied", "SecurityError");
  });
}

/** The system colour scheme (the browser boundary). */
function systemPrefersDark(dark: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) => ({ matches: dark && query.includes("dark"), media: query }) as MediaQueryList,
  );
}

afterEach(() => {
  root.removeAttribute("data-theme");
});

describe("theme", () => {
  it.each(["light", "dark", "system"] as const)("remembers the %s theme", (theme) => {
    applyTheme(theme);

    expect(storedTheme()).toBe(theme);
    expect(localStorage.getItem(KEY)).toBe(theme);
  });

  it.each(["light", "dark"] as const)("shows the page in the %s theme", (theme) => {
    applyTheme(theme);

    expect(root).toHaveAttribute("data-theme", theme);
  });

  it("follows the system theme by clearing the page's own", () => {
    applyTheme("dark");

    applyTheme("system");

    expect(root).not.toHaveAttribute("data-theme");
  });

  it("follows the system when this browser chose nothing", () => {
    expect(storedTheme()).toBe("system");
  });

  it("follows the system when storage is unavailable", () => {
    localStorage.setItem(KEY, "dark");
    blockStorage();

    expect(storedTheme()).toBe("system");
  });

  it("still applies a theme when storage is unavailable", () => {
    blockStorage();

    applyTheme("dark");

    expect(root).toHaveAttribute("data-theme", "dark");
  });

  it("applies the theme this browser chose before", () => {
    localStorage.setItem(KEY, "light");

    applyStoredTheme();

    expect(root).toHaveAttribute("data-theme", "light");
  });

  it.each([
    ["the dark theme is chosen", "dark", false, true],
    ["the light theme is chosen on a dark system", "light", true, false],
    ["the system is dark", "system", true, true],
    ["the system is light", "system", false, false],
  ] as const)("knows whether the page is dark when %s", (_case, theme, systemDark, dark) => {
    systemPrefersDark(systemDark);

    applyTheme(theme);

    expect(isDark()).toBe(dark);
  });
});
