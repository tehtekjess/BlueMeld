// The colour theme: light, dark, or the system's, remembered in this browser.

export type Theme = "light" | "dark" | "system";
const KEY = "bluemeld.theme";

/** The theme this browser last chose; "system" when none was stored or storage is unavailable. */
export function storedTheme(): Theme {
  try {
    return (localStorage.getItem(KEY) as Theme | null) || "system";
  } catch {
    return "system";
  }
}

/** Show the page in theme `t` and remember it in this browser. */
export function applyTheme(t: Theme): void {
  const root = document.documentElement;
  if (t === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", t);
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* storage unavailable: the theme still applies to this page */
  }
}

/** Apply the theme this browser last chose. */
export function applyStoredTheme(): void {
  applyTheme(storedTheme());
}

/** Whether the page shows the dark theme, chosen or from the system. */
export function isDark(): boolean {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr) return attr === "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}
