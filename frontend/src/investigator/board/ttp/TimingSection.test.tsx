import { describe, expect, it } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import type { TTPReport } from "@shared/types";
import { held } from "../../../test/held";
import { draft, drawerOf, openDrawer } from "./ttpTestKit";

/** The PATCH bodies sent for report `t`. */
function patches(api: ReturnType<typeof openDrawer>["api"], t: TTPReport): unknown[] {
  return api.called(`PATCH /ttp-reports/${t.id}`).map((c) => c.body);
}

describe("TTP form: quick timing changes", () => {
  it("sends confidence changes one at a time, the last choice last (regression: they could land out of order)", async () => {
    const t = draft({ confidence: "high" });
    const patch = held(t);
    const { api } = openDrawer(t, { "PATCH /ttp-reports/:id": patch.handler });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("tab", { name: "Low" }));
    fireEvent.click(within(d).getByRole("tab", { name: "Medium" }));

    await waitFor(() => expect(patches(api, t)).toEqual([{ confidence: "low" }]));
    expect(within(d).getByRole("tab", { name: "Medium" })).toHaveAttribute("aria-selected", "true");
    patch.release(0);
    await waitFor(() => expect(patches(api, t)).toEqual([{ confidence: "low" }, { confidence: "medium" }]));
    patch.release(1);
  });

  it("sends precision changes one at a time, the last choice last (regression: they could land out of order)", async () => {
    const t = draft({ precision: "second" });
    const patch = held(t);
    const { api } = openDrawer(t, { "PATCH /ttp-reports/:id": patch.handler });
    const select = within(await drawerOf(t)).getByRole("combobox", { name: "Time precision" });

    fireEvent.change(select, { target: { value: "minute" } });
    fireEvent.change(select, { target: { value: "day" } });

    await waitFor(() => expect(patches(api, t)).toEqual([{ precision: "minute" }]));
    expect(select).toHaveValue("day");
    patch.release(0);
    await waitFor(() => expect(patches(api, t)).toEqual([{ precision: "minute" }, { precision: "day" }]));
    patch.release(1);
  });

  it("sends first-seen changes one at a time, the last one last (regression: they could land out of order)", async () => {
    const t = draft({ first_seen: "2026-09-21T16:05:00Z" });
    const patch = held(t);
    const { api } = openDrawer(t, { "PATCH /ttp-reports/:id": patch.handler });
    const first = within(await drawerOf(t)).getByLabelText("First seen (UTC)");

    fireEvent.change(first, { target: { value: "2026-09-21T16:00:00" } });
    fireEvent.blur(first);
    fireEvent.change(first, { target: { value: "2026-09-21T15:00:00" } });
    fireEvent.blur(first);

    await waitFor(() => expect(patches(api, t)).toEqual([{ first_seen: "2026-09-21T16:00:00Z" }]));
    patch.release(0);
    await waitFor(() =>
      expect(patches(api, t)).toEqual([{ first_seen: "2026-09-21T16:00:00Z" }, { first_seen: "2026-09-21T15:00:00Z" }]),
    );
    patch.release(1);
  });
});
