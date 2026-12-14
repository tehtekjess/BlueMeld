# CSS style guide

This guide covers the frontend's stylesheets: `src/shared/styles/` (global) and each bundle's and feature's own `.css` file. The frontend uses plain CSS with design tokens, without a preprocessor or CSS-in-JS. It builds on the principles in [README.md](README.md).

## 1. Tools

- **Prettier** lays the files out: 120 columns, LF line endings.
- **Stylelint** checks them with `stylelint-config-standard`, plus the rules below (`.stylelintrc.json`).

Run both with `python scripts/check.py web-format css-lint`; add `--fix` to apply automatic fixes.

## 2. Design tokens

All visual constants are custom properties on `:root` in `src/shared/styles/base.css`:
- colours (by role, such as `--danger`, `--text-2`, `--accent`, not by hue);
- radii;
- shadows;
- font families and sizes;
- z-index layers;
- durations.

- **No literal colours, z-indexes or font families** outside the token definitions. Stylelint's `declaration-strict-value` enforces this for colour properties, `fill`, `stroke`, `z-index` and `font-family`; named colours are banned outright.
- **Radii** use tokens too (`--radius`, `--radius-sm`). Stylelint doesn't enforce that yet, so review does.
- **Spacing has no tokens yet.** It is written in `px`, like the code around it. A spacing scale on `:root` is on the engineering backlog (README), and the conversion will move every value at once.
- **A new token** gets a role name, a light value, and a dark value. Dark values are defined twice: under `@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` and under `:root[data-theme="dark"]`, so a new colour token is three edits in `base.css`.
- **Sizes scale with `--scale`** (Management uses 1.1). Use `rem` for type. Spacing in `px` doesn't scale until the spacing tokens land.

## 3. Selectors and naming

- **Class names** are `kebab-case` and prefixed by their component or area: `bcard-head`, `rsec-title`, `ve-event`. Use a modifier as a second class (`bcard selected`), not a longer selector.
- **No ID selectors** (`selector-max-id: 0`). Use no more than 4 compound selectors, and keep specificity low: one class is usually enough.
- **No `!important`** (`declaration-no-important`). If you need it, the specificity is wrong.
- **No element selectors in component CSS,** except for resets in `base-elements.css`.
- **Nesting** is at most two levels deep (`max-nesting-depth`).
- **Styling state.** Style with attributes the markup already has when you can: `[aria-selected="true"]`, `[disabled]`, `:focus-visible`.

## 4. Files

- **Global styles** live only in `shared/styles/`: `base.css` (tokens), `base-elements.css` (resets, typography, utilities), `components.css` and its parts `components-surfaces.css`, `components-shell.css`, `components-content.css`, `components-checklist.css`, `components-drawer.css` and `components-forms.css` (the shared UI kit in `shared/ui/`), and `board.css` and its parts `board-reports.css` and `board-ttp.css` (shared board pieces). `index.ts` imports them in that order.
- **Each bundle or feature** has its own file, imported by its entry point or component. A class used by one feature lives in that feature's file.
- **Files stay under about 400 lines;** split by component when they grow.

## 5. Layout and responsiveness

- **Use flexbox and grid,** with no floats or absolute-positioning tricks for layout.
- **Breakpoints** are the ones the app already uses: 1100 px, 860 px and 720 px. Name them in a comment where they're used, and don't invent new ones without a design reason.
- **No horizontal page scrolling** at any width down to 720 px.

## 6. Accessibility and motion

- **Never remove focus outlines.** Style `:focus-visible` instead.
- **Contrast.** Text and its background meet WCAG AA in both themes: 4.5:1 for body text, 3:1 for large text and icons.
  - `src/shared/styles/contrast.test.ts` reads the tokens from `base.css` and checks every text-on-background pair in both themes, and white initials on the identity palettes. A new text or fill token adds its pairs there.
  - Coloured text on a tint uses the `-text` token, not the fill colour: `--band-red-text` on `--band-red-soft`, `--st-contained-text` on `--st-contained-soft`. White text on a solid fill uses `--accent-solid` or `--danger-solid`.
  - Dim with colour (`--muted`, `--surface-2`), never with `opacity`, which pulls text under the ratio.
- **Animations and transitions** respect `@media (prefers-reduced-motion: reduce)`.
- **Colour is never the only signal.** Pair it with text, an icon or a pattern, as the TLP and status pills do.

## 7. Comments

- **A file starts with a comment** saying what it styles.
- **A rule that exists for a reason the selector doesn't show** (a browser quirk, a stacking-context fix, a magic offset that matches a token elsewhere) gets a comment.
- **No commented-out rules.**
