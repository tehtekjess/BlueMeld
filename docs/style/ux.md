# UX and design guide

How BlueMeld should look and behave, and how a change to what people see is reviewed. The stylesheet rules are in [css.md](css.md), the component rules in [typescript.md](typescript.md#5-react), and the tests a screen needs in [testing.md](testing.md#8-ui-and-ux-tests-for-a-feature). It builds on the principles in [README.md](README.md).

## 1. Who it is for

BlueMeld is used during incidents, by people who work in commercial security tools all day and hold it to that standard.

| Who | How they use it | What that asks of a screen |
|---|---|---|
| Hunters: investigators and their leads, often junior | For hours at a stretch, under time pressure, with other tools open beside it | The next step is obvious, entering a finding is fast, and nothing needs explaining twice |
| The Intel cell | Reading and judging many reports and answers | Dense lists that compare well, with each item's state visible at a glance |
| Management: an IR lead, a CISO, a client's executives | Short visits, to decide | The answer first, in plain words, with nothing technical in the way |
| Gold and admins | Now and then, one task at a time | Each task complete on one screen, with a clear confirmation |

**The bar for every screen:** an IR lead who sees it for the first time takes it for a finished product that a firm would pay for.

## 2. What a finished screen has

- **One primary action.** A view has one primary button. Every other action is a default or ghost button, or sits in a menu.
- **The kit, not a one-off.** Build from `shared/ui/` and the patterns pages already use: the page head, panels, sections, tables, the drawer, dialogs. A new pattern is added to the kit and used everywhere it fits, never styled for one page.
- **Alignment.** Controls in a row share a height and a baseline. Columns line up down the page. An action on a row sits in the same place on every row. Boxes side by side are the same height unless there is a reason they shouldn't be, and their actions line up at the bottom; the browser tests check it with `unevenRows` (`frontend/e2e/widths.ts`).
- **A clear order of importance.** A reader finds the subject, its state and the next action in one glance. Secondary text is muted. A view uses at most three sizes of text.
- **Density without clutter.** Rows are compact: the kit's 32 px controls, and 26 px inside rows. Space separates groups; it does not pad every element.
- **Every state is designed,** not only the typical one:
  - empty, with a sentence saying what would fill it and the first action;
  - loading, and an error with **Try again**;
  - one item, a typical amount, and the most the limits allow;
  - long text: a long name, a long title, and one unbroken string of 80 characters.

  Nothing clips, overlaps or pushes the layout in any of them.
- **A plan for growth.** A list that can grow says what happens at ten times its usual length: folding, "Show all", paging, or drawing only the rows on screen.
- **Plain words.**
  - Sentence case. A button names its action ("Add a requirement"), never "OK" or "Submit".
  - One word for one thing on every screen: the organization's labels (`useLabels()`) and the glossary.
  - Counts carry their noun ("3 questions"), and no internal name reaches the screen.
  - An error is a sentence that says what happened and what to do ([README.md §7](README.md#7-errors)).
- **Colour carries meaning.** It marks a status or a severity and nothing else, and it is never the only signal ([css.md §6](css.md#6-accessibility-and-motion)). The dark theme is designed, not inverted.
- **Feedback for every action.** A button shows that it is working (`busy`). Success is visible: the thing changes, or a toast says so. A failure keeps what the person typed.
- **Keyboard.** Every action can be reached without a mouse. Focus is visible, and returns to where it was when a dialog closes. Escape closes the topmost layer only.
- **No rough edges.**
  - Nothing jumps when data arrives.
  - No empty state flashes before the data loads.
  - Cut-off text can always be read in full, by a tooltip or by opening it.
  - No scrollbar sits inside another.
  - A control that can't act is hidden, or disabled with a reason the person can see.
- **Consistency with what exists.** Before designing a page, open the nearest existing page and follow its structure.

## 3. Screen sizes and browsers

- **Widths.** The app works from 720 px wide up to a wide monitor ([css.md §5](css.md#5-layout-and-responsiveness)). A change is checked at 1440, 1280, 1000, 800 and 720 px: the usual desktop, a laptop, one width inside each breakpoint band, and the narrowest.
- **At every width:**
  - the page never scrolls sideways;
  - the main action is on screen;
  - a wide table scrolls inside its own container, or drops its least useful columns;
  - a row of cells wraps instead of shrinking its text;
  - a dialog fits a laptop's window (1280 × 720) with its buttons in view.
- **Both themes,** light and dark, at each width.
- **Browsers.** The supported browsers are the engines the end-to-end suite runs: Chromium (Chrome and Edge), Firefox, and WebKit (Safari).

## 4. The design review

Every change to what people see is looked at before it merges. Tests show that a screen is drawn and that a task can be done; only looking shows whether it reads as a professional product.

- **When.** Before the merge, for any change people can see. A new page or a new pattern is reviewed twice: first as a mock or on sample data, before anything is built on it, and again when it is finished.
- **What is reviewed.** Screenshots, or the running app, of each changed view:
  - at 1440, 1280 and 720 px wide at least;
  - in both themes;
  - in its typical and its heaviest state, and its empty state when it has one;
  - beside the nearest existing page, for consistency.
- **Who.** Someone who did not write it. An author working alone reviews from the screenshots, not from memory of the code. A new page or pattern is also approved by the product's owner.
- **The question.** Would the people in section 1 take this for a finished product? What would they find confusing, slow or amateur?
- **The checklist:**
  - [ ] One primary action; the other actions are quieter or in a menu.
  - [ ] Built from the kit; nothing styled for this page alone.
  - [ ] Rows, columns and row actions are aligned.
  - [ ] The subject, its state and the next action are found in one glance.
  - [ ] Empty, loading, error, typical, heaviest and long-text states all hold.
  - [ ] Words are plain, in sentence case, and the same as on other screens.
  - [ ] Colour marks meaning only, and both themes read well.
  - [ ] Every action gives feedback, and a failure keeps the person's input.
  - [ ] The task can be done by keyboard, and focus is visible.
  - [ ] It holds at every width in section 3.
  - [ ] It matches the nearest existing page.
- **The outcome.** Each finding gets a severity on the 0 to 4 scale in [`ux-testing/method.md`](../../ux-testing/method.md). A major (3) or catastrophic (4) finding is fixed before the merge. A minor or cosmetic one is fixed, or recorded with a reason.

## 5. Testing with people

The stories in [`ux-testing/`](../../ux-testing/README.md) are run with real people in each role, and measure success, time on task and ease.

- **A feature that changes what a role does** updates that role's script in a story and the coverage table (`ux-testing/coverage.md`), so the next session covers it.
- **A session is the only test of whether a newcomer finds their way.** Run one before a release that changes a role's main path, when people are available.
