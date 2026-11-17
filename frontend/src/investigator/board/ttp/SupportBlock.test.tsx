import { describe, expect, it } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { failOnce, reply } from "../../../test/render";
import events from "../../../test/fixtures/api/investigation-events.json";
import evidence from "../../../test/fixtures/api/investigation-evidence.json";
import { draft, drawerOf, inv, openDrawer } from "./ttpTestKit";

/** What the block cites: the board's list it reads (`/investigations/:id/<list>`), its load error's title,
 * the picker's name, and the recorded list. */
const PICKERS = [
  ["events", "Could not load the board's events", "Add an event", events],
  ["evidence", "Could not load the board's evidence", "Add evidence", evidence],
] as const;

/** The load error titled `title` in the drawer `d`. */
async function loadError(d: HTMLElement, title: string): Promise<HTMLElement> {
  const error = (await within(d).findByText(title)).closest<HTMLElement>("[data-testid='load-error']");
  if (!error) throw new Error(`"${title}" is not a load error`);
  return error;
}

describe("TTP form: citing events and evidence", () => {
  it.each(PICKERS)(
    "says why the board's %s failed to load, instead of offering nothing to cite",
    async (list, title, picker) => {
      const t = draft();
      openDrawer(t, { [`GET /investigations/:id/${list}`]: reply(500, { detail: "Database unavailable" }) });
      const d = await drawerOf(t);

      const error = await loadError(d, title);

      expect(error).toHaveTextContent("Database unavailable");
      expect(within(d).queryByRole("combobox", { name: picker })).not.toBeInTheDocument();
    },
  );

  it.each(PICKERS)("loads the board's %s again on Try again", async (list, title, picker, rows) => {
    const t = draft();
    const { api } = openDrawer(t, { [`GET /investigations/:id/${list}`]: failOnce(rows) });
    const d = await drawerOf(t);
    const error = await loadError(d, title);

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(d).findByRole("combobox", { name: picker })).toBeInTheDocument();
    expect(within(d).queryByText(title)).not.toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/${list}`)).toHaveLength(2);
  });
});
