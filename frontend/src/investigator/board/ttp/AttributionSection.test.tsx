import { describe, expect, it } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import type { TTPReport } from "@shared/types";
import { held } from "../../../test/held";
import { failOnce, reply } from "../../../test/render";
import actors from "../../../test/fixtures/api/threat-actors.json";
import { draft, drawerOf, openDrawer } from "./ttpTestKit";

/** The load error titled `title` in the drawer `d`. */
async function loadError(d: HTMLElement, title: string): Promise<HTMLElement> {
  const error = (await within(d).findByText(title)).closest<HTMLElement>("[data-testid='load-error']");
  if (!error) throw new Error(`"${title}" is not a load error`);
  return error;
}

describe("TTP form: the threat actor", () => {
  it("says why the threat actors failed to load, instead of a list without them", async () => {
    const t = draft();
    openDrawer(t, { "GET /threat-actors": reply(500, { detail: "Database unavailable" }) });
    const d = await drawerOf(t);

    const error = await loadError(d, "Could not load the threat actors");

    expect(error).toHaveTextContent("Database unavailable");
    expect(within(d).queryByRole("option", { name: "Propose a new actor…" })).not.toBeInTheDocument();
  });

  it("loads the threat actors again on Try again", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "GET /threat-actors": failOnce(actors) });
    const d = await drawerOf(t);
    const error = await loadError(d, "Could not load the threat actors");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(d).findByDisplayValue(t.threat_actor!.name)).toBeInTheDocument();
    expect(within(d).queryByText("Could not load the threat actors")).not.toBeInTheDocument();
    expect(api.called("GET /threat-actors")).toHaveLength(2);
  });
});

describe("TTP form: choices that save as they change", () => {
  const patchesOf = (api: ReturnType<typeof openDrawer>["api"], t: TTPReport) =>
    api.called(`PATCH /ttp-reports/${t.id}`).map((c) => c.body);

  it("shows the attribution confidence picked while it saves, and saves quick picks one at a time (regression W2-FA-8)", async () => {
    const t = draft({ attribution_confidence: "unknown" });
    const patch = held(t);
    const { api } = openDrawer(t, { "PATCH /ttp-reports/:id": patch.handler });
    const d = await drawerOf(t);
    const select = within(d).getByRole("combobox", { name: "Attribution confidence" });

    fireEvent.change(select, { target: { value: "likely" } });
    expect(select).toHaveValue("likely");
    fireEvent.change(select, { target: { value: "confirmed" } });

    expect(select).toHaveValue("confirmed");
    expect(patchesOf(api, t)).toEqual([{ attribution_confidence: "likely" }]);
    patch.release(0);
    await waitFor(() =>
      expect(patchesOf(api, t)).toEqual([
        { attribution_confidence: "likely" },
        { attribution_confidence: "confirmed" },
      ]),
    );
    patch.release(1);
  });

  it("saves quick threat actor picks one at a time, the last pick last (regression W2-FA-8)", async () => {
    const t = draft();
    const [first, second] = actors.filter((a) => a.id !== t.threat_actor?.id);
    const patch = held(t);
    const { api } = openDrawer(t, { "PATCH /ttp-reports/:id": patch.handler });
    const d = await drawerOf(t);
    const select = await within(d).findByRole("combobox", { name: "Threat actor" });

    fireEvent.change(select, { target: { value: first!.id } });
    fireEvent.change(select, { target: { value: second!.id } });

    expect(select).toHaveValue(second!.id);
    expect(patchesOf(api, t)).toEqual([{ threat_actor_id: first!.id }]);
    patch.release(0);
    await waitFor(() =>
      expect(patchesOf(api, t)).toEqual([{ threat_actor_id: first!.id }, { threat_actor_id: second!.id }]),
    );
    patch.release(1);
  });
});
