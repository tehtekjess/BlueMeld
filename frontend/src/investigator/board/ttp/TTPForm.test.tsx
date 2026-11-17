import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { BoardHeader, FormField, TTPReport } from "@shared/types";
import { held } from "../../../test/held";
import { nth, reply } from "../../../test/render";
import actors from "../../../test/fixtures/api/threat-actors.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import subnets from "../../../test/fixtures/api/workspace-subnets.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import techniques from "../../../test/fixtures/api/techniques.json";
import { recordedBoard } from "../boardTestKit";
import { draft, drawerOf, inv, openDrawer, recordedTtp } from "./ttpTestKit";

const field = (key: string): FormField => recordedTtp.fields.find((f) => f.key === key)!;
const target = recordedTtp.systems[0]!;
const tool = recordedTtp.observables.find((o) => o.field_key === "tool")!;
const supporting = recordedTtp.observables.find((o) => !o.field_key)!;
const proposed = actors.find((a) => a.curation === "proposed")!;
const dc01 = systems.find((s) => s.label === "DC-01")!;
const coachOn = { ...recordedBoard, coach: { enabled: true, paused: false, mode: "training" } } as BoardHeader;

/** The PATCH bodies sent for report `t`. */
function patches(api: ReturnType<typeof openDrawer>["api"], t: TTPReport): unknown[] {
  return api.called(`PATCH /ttp-reports/${t.id}`).map((c) => c.body);
}

describe("TTP form: technique", () => {
  it("changes the technique by search, or keeps it", async () => {
    const t = draft();
    const pick = techniques.find((x) => x.attack_id !== t.attack_id)!;
    const { api } = openDrawer(t, { "GET /techniques": techniques });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: "Change" }));
    fireEvent.click(within(d).getByRole("button", { name: `Keep ${t.attack_id}` }));
    expect(within(d).queryByRole("button", { name: /^Keep/ })).not.toBeInTheDocument();
    fireEvent.click(within(d).getByRole("button", { name: "Change" }));
    fireEvent.change(within(d).getByPlaceholderText(/Search technique ID or name/), {
      target: { value: pick.attack_id },
    });
    // the search waits for a pause in typing, then asks the server
    const result = await within(d).findByRole(
      "button",
      { name: new RegExp(`^${pick.attack_id.replace(".", "\\.")}`) },
      { timeout: 3000 },
    );
    fireEvent.click(result);

    await waitFor(() => expect(patches(api, t)).toEqual([{ attack_id: pick.attack_id }]));
    await waitFor(() => expect(within(d).getByRole("button", { name: "Change" })).toBeInTheDocument());
  });

  it("sets the technique once when Enter is pressed twice (regression: each Enter sent it again)", async () => {
    const t = draft({ attack_id: null, technique: null, tactics: [] });
    const pick = techniques[0]!;
    const { api } = openDrawer(t, {
      "GET /techniques": techniques,
      "PATCH /ttp-reports/:id": () => new Promise(() => undefined),
    });
    const d = await drawerOf(t);
    const search = within(d).getByPlaceholderText(/Search technique ID or name/);
    fireEvent.change(search, { target: { value: pick.attack_id } });
    await within(d).findByRole(
      "button",
      { name: new RegExp(`^${pick.attack_id.replace(".", "\\.")}`) },
      { timeout: 3000 },
    );

    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(patches(api, t)).toEqual([{ attack_id: pick.attack_id }]);
  });

  it("starts with the search for a report without a technique", async () => {
    const t = draft({ attack_id: null, technique: null, tactics: [] });
    openDrawer(t, { "GET /techniques": techniques });
    const d = await drawerOf(t);

    expect(within(d).getByPlaceholderText(/Search technique ID or name/)).toBeInTheDocument();
    expect(within(d).queryByRole("button", { name: /^Keep/ })).not.toBeInTheDocument();
  });

  it("shows a technique's only tactic, and its gloss", async () => {
    const t = draft();
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d).getByText("Collection")).toBeInTheDocument();
    expect(within(d).getByText(t.technique!.gloss)).toBeInTheDocument();
    expect(within(d).queryByRole("combobox", { name: "Tactic" })).not.toBeInTheDocument();
  });

  it("asks for the tactic when the technique serves several", async () => {
    const t = draft({ tactics: ["execution", "persistence"], tactic: null });
    const { api } = openDrawer(t);
    const d = await drawerOf(t);
    const tactic = within(d).getByRole("combobox", { name: "Tactic" });
    expect(tactic).toHaveClass("warn");

    fireEvent.change(tactic, { target: { value: "persistence" } });
    fireEvent.change(tactic, { target: { value: "" } });

    await waitFor(() => expect(patches(api, t)).toEqual([{ tactic: "persistence" }, { tactic: null }]));
  });

  it("shows the tactic picked while it saves, and saves quick picks one at a time (regression W2-FA-8)", async () => {
    const t = draft({ tactics: ["execution", "persistence"], tactic: null });
    const patch = held(t);
    const { api } = openDrawer(t, { "PATCH /ttp-reports/:id": patch.handler });
    const d = await drawerOf(t);
    const tactic = within(d).getByRole("combobox", { name: "Tactic" });

    fireEvent.change(tactic, { target: { value: "execution" } });
    fireEvent.change(tactic, { target: { value: "persistence" } });

    expect(tactic).toHaveValue("persistence");
    expect(patches(api, t)).toEqual([{ tactic: "execution" }]);
    patch.release(0);
    await waitFor(() => expect(patches(api, t)).toEqual([{ tactic: "execution" }, { tactic: "persistence" }]));
    patch.release(1);
  });
});

describe("TTP form: narrative and timing", () => {
  it("names each field from its label (regression: the labels named nothing)", async () => {
    const t = draft();
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d).getByLabelText("Title")).toBe(within(d).getByRole("textbox", { name: "Title" }));
    expect(within(d).getByLabelText("Draft for Management")).toBeInTheDocument();
    expect(within(d).getByLabelText("First seen (UTC)")).toHaveAttribute("type", "datetime-local");
    expect(within(d).getByLabelText("Time precision").tagName).toBe("SELECT");
    expect(within(d).getByRole("tablist", { name: "Confidence" })).toBeInTheDocument();
    expect(await within(d).findByRole("combobox", { name: "Threat actor" })).toBeInTheDocument();
    expect(within(d).getByRole("combobox", { name: "Attribution confidence" })).toBeInTheDocument();
  });

  it.each([
    ["Title", "title", "Archive via 7-Zip on FS-01"],
    ["Behavior", "behavior", "7z.exe archived the finance share with a password."],
    ["Draft for Management", "management_text", "The attacker packed the finance files."],
    ["Attribution rationale", "attribution_rationale", "Same lure and infrastructure."],
  ])("saves the %s when the field is left", async (label, key, value) => {
    const t = draft();
    const { api } = openDrawer(t);
    const box = within(await drawerOf(t)).getByRole("textbox", { name: label });

    fireEvent.focus(box);
    fireEvent.change(box, { target: { value } });
    fireEvent.blur(box);

    await waitFor(() => expect(patches(api, t)).toEqual([{ [key]: value }]));
  });

  it("asks the coach to draft the management text when the coach is on", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "POST /investigations/:id/coach/rewrite": {} }, { board: coachOn });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByText("Draft it with the coach"));

    expect(await screen.findByText("The coach is drafting it; the draft appears as a card")).toBeInTheDocument();
    expect(api.called(`POST /investigations/${inv.id}/coach/rewrite`).map((c) => c.body)).toEqual([
      { target: "ttp_management_text", ttp_report_id: t.id },
    ]);
  });

  it("asks the coach once on a double click (regression: each click queued another draft)", async () => {
    const t = draft();
    const { api } = openDrawer(
      t,
      { "POST /investigations/:id/coach/rewrite": () => new Promise(() => undefined) },
      { board: coachOn },
    );

    const coach = within(await drawerOf(t)).getByRole("button", { name: "Draft it with the coach" });

    fireEvent.click(coach);
    fireEvent.click(coach);

    expect(api.called(`POST /investigations/${inv.id}/coach/rewrite`)).toHaveLength(1);
  });

  it("names the coach's button for what it does (regression KD-42)", async () => {
    const t = draft();
    openDrawer(t, {}, { board: coachOn });

    expect(within(await drawerOf(t)).getByRole("button", { name: "Draft it with the coach" })).toBeInTheDocument();
  });

  it("a click on the field's label asks the coach nothing (regression KD-42)", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "POST /investigations/:id/coach/rewrite": {} }, { board: coachOn });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByText(/^Draft for Management/));

    expect(api.called(`POST /investigations/${inv.id}/coach/rewrite`)).toEqual([]);
  });

  it("offers no coach draft with the coach off", async () => {
    const t = draft();
    openDrawer(t);

    expect(within(await drawerOf(t)).queryByText("Draft it with the coach")).not.toBeInTheDocument();
  });

  it("saves a changed first-seen time on blur, in UTC, and not an unchanged one", async () => {
    const t = draft({ first_seen: "2026-09-21T16:05:00Z" });
    const { api } = openDrawer(t);
    const first = within(await drawerOf(t)).getByLabelText("First seen (UTC)");

    fireEvent.blur(first);
    fireEvent.change(first, { target: { value: "2026-09-21T16:00:00" } });
    fireEvent.blur(first);

    await waitFor(() => expect(patches(api, t)).toEqual([{ first_seen: "2026-09-21T16:00:00Z" }]));
  });

  it("clears the last-seen time", async () => {
    const t = draft();
    const { api } = openDrawer(t);
    const last = within(await drawerOf(t)).getByLabelText("Last seen (UTC)");

    fireEvent.change(last, { target: { value: "" } });
    fireEvent.blur(last);

    await waitFor(() => expect(patches(api, t)).toEqual([{ last_seen: null }]));
  });

  it("saves the precision and the confidence", async () => {
    const t = draft();
    const { api } = openDrawer(t);
    const d = await drawerOf(t);

    fireEvent.change(within(d).getByDisplayValue("second"), { target: { value: "minute" } });
    fireEvent.click(within(d).getByRole("tab", { name: "Medium" }));

    await waitFor(() => expect(patches(api, t)).toEqual([{ precision: "minute" }, { confidence: "medium" }]));
  });

  it("says why a field could not be saved", async () => {
    const t = draft();
    openDrawer(t, { "PATCH /ttp-reports/:id": reply(409, { detail: "The report is under review" }) });
    const d = await drawerOf(t);

    fireEvent.change(within(d).getByDisplayValue("second"), { target: { value: "day" } });

    expect(await screen.findByText("The report is under review")).toBeInTheDocument();
  });
});

describe("TTP form: attribution", () => {
  it("sets the actor and how sure the team is", async () => {
    const t = draft();
    const { api } = openDrawer(t);
    const d = await drawerOf(t);
    const actor = await within(d).findByDisplayValue(t.threat_actor!.name);

    expect(within(d).getByRole("option", { name: `${proposed.name} (proposed)` })).toBeInTheDocument();
    fireEvent.change(actor, { target: { value: proposed.id } });
    fireEvent.change(within(d).getByDisplayValue("Unattributed"), { target: { value: "likely" } });

    await waitFor(() =>
      expect(patches(api, t)).toEqual([{ threat_actor_id: proposed.id }, { attribution_confidence: "likely" }]),
    );
  });

  it("lists the report's own actor when the workspace's list doesn't have it", async () => {
    const t = draft({
      threat_actor: { id: "ta_elsewhere", name: "OTHER SPIDER", curation: "curated", kind: "named", is_default: false },
    });
    openDrawer(t);

    expect(await within(await drawerOf(t)).findByRole("option", { name: "OTHER SPIDER" })).toBeInTheDocument();
  });

  it("proposes a new actor with Enter, as a named actor", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "POST /threat-actors": { id: "ta_new", name: "Night Owl" } });
    const d = await drawerOf(t);
    fireEvent.change(await within(d).findByDisplayValue(t.threat_actor!.name), { target: { value: "__new" } });

    fireEvent.change(within(d).getByRole("combobox", { name: "Kind" }), { target: { value: "named" } });
    const name = within(d).getByPlaceholderText("Name or cluster label");
    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.change(name, { target: { value: "  Night Owl " } });
    fireEvent.keyDown(name, { key: "Enter" });

    await waitFor(() =>
      expect(api.called("POST /threat-actors").map((c) => c.body)).toEqual([
        { name: "Night Owl", kind: "named", workspace_id: inv.workspace_id },
      ]),
    );
    await waitFor(() => expect(within(d).queryByPlaceholderText("Name or cluster label")).not.toBeInTheDocument());
  });

  it("proposes once on Enter twice, or Enter then Propose (regression: nothing waited for the proposal)", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "POST /threat-actors": () => new Promise(() => undefined) });
    const d = await drawerOf(t);
    fireEvent.change(await within(d).findByDisplayValue(t.threat_actor!.name), { target: { value: "__new" } });
    const name = within(d).getByPlaceholderText("Name or cluster label");
    fireEvent.change(name, { target: { value: "Night Owl" } });

    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.click(within(d).getByRole("button", { name: "Propose" }));

    expect(api.called("POST /threat-actors")).toHaveLength(1);
  });

  it("cancels a proposal", async () => {
    const t = draft();
    openDrawer(t);
    const d = await drawerOf(t);
    fireEvent.change(await within(d).findByDisplayValue(t.threat_actor!.name), { target: { value: "__new" } });

    fireEvent.click(within(d).getByRole("button", { name: "Cancel" }));

    expect(within(d).queryByPlaceholderText("Name or cluster label")).not.toBeInTheDocument();
  });

  it("says why a proposal failed", async () => {
    const t = draft();
    openDrawer(t, { "POST /threat-actors": reply(422, { detail: "The name is too long" }) });
    const d = await drawerOf(t);
    fireEvent.change(await within(d).findByDisplayValue(t.threat_actor!.name), { target: { value: "__new" } });
    fireEvent.change(within(d).getByPlaceholderText("Name or cluster label"), { target: { value: "x".repeat(300) } });

    fireEvent.click(within(d).getByRole("button", { name: "Propose" }));

    expect(await screen.findByText("The name is too long")).toBeInTheDocument();
  });
});

describe("TTP form: template fields", () => {
  it("removes a filed observable from its field", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "DELETE /ttp-reports/:id/observables/:oid": {} });

    fireEvent.click(within(await drawerOf(t)).getByRole("button", { name: `Remove from ${field("tool").label}` }));

    await waitFor(() =>
      expect(api.called(`DELETE /ttp-reports/${t.id}/observables/${tool.observable_id}`)).toHaveLength(1),
    );
    expect(api.called(`DELETE /ttp-reports/${t.id}/observables/${tool.observable_id}`)[0]!.query.get("field_key")).toBe(
      "tool",
    );
  });

  it("offers nothing more for a single-value field once it is filled, and a picker for an empty one", async () => {
    const t = draft();
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d.querySelector<HTMLElement>("#ttp-field-tool")!).queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      within(d.querySelector<HTMLElement>("#ttp-field-source_path")!).getByPlaceholderText("Add by value (file)"),
    ).toBeInTheDocument();
  });

  it("keeps the picker on a field that takes several values", async () => {
    const t = draft({ fields: t0Fields({ tool: { multiple: true } }) });
    openDrawer(t);

    expect(
      within((await drawerOf(t)).querySelector<HTMLElement>("#ttp-field-tool")!).getByPlaceholderText(
        "Add by value (process, file)",
      ),
    ).toBeInTheDocument();
  });

  it("files a board observable that fits an empty field with one click", async () => {
    const candidate = observables.find((o) => o.type === "file" && o.observable_id !== tool.observable_id)!;
    const t = draft({
      candidates: {
        source_path: [{ ...candidate, observable_id: candidate.observable_id }],
      } as TTPReport["candidates"],
    });
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/observables": {} });

    fireEvent.click(within(await drawerOf(t)).getByTitle(`File under ${field("source_path").label}`));

    await waitFor(() =>
      expect(api.called(`POST /ttp-reports/${t.id}/observables`).map((c) => c.body)).toEqual([
        { observable_id: candidate.observable_id, field_key: "source_path" },
      ]),
    );
  });

  it("files a candidate once when its chip is clicked again before the report reloads (regression: each click filed it)", async () => {
    const candidate = observables.find((o) => o.type === "file" && o.observable_id !== tool.observable_id)!;
    const t = draft({ candidates: { source_path: [candidate] } as TTPReport["candidates"] });
    const changed = vi.fn(() => new Promise<void>(() => undefined));
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/observables": {} }, { changed });
    const chip = within(await drawerOf(t)).getByTitle(`File under ${field("source_path").label}`);

    fireEvent.click(chip);
    fireEvent.click(chip);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    fireEvent.click(chip);

    expect(api.called(`POST /ttp-reports/${t.id}/observables`)).toHaveLength(1);
    expect(chip).toBeDisabled();
  });

  it.each([
    [
      "a filed observable",
      (d: HTMLElement) => within(d).getByRole("button", { name: `Remove from ${field("tool").label}` }),
      tool,
    ],
    [
      "a supporting observable",
      (d: HTMLElement) =>
        nth(
          within(within(d).getByText("Supporting observables").closest<HTMLElement>("section")!).getAllByRole(
            "button",
            { name: "Remove" },
          ),
          0,
        ),
      supporting,
    ],
  ])(
    "removes %s once when its ✕ is clicked again before the report reloads (regression: the second click got a 404)",
    async (_what, removeButton, o) => {
      const t = draft();
      const changed = vi.fn(() => new Promise<void>(() => undefined));
      const { api } = openDrawer(t, { "DELETE /ttp-reports/:id/observables/:oid": {} }, { changed });
      const remove = removeButton(await drawerOf(t));

      fireEvent.click(remove);
      fireEvent.click(remove);
      await waitFor(() => expect(changed).toHaveBeenCalled());
      fireEvent.click(remove);

      expect(api.called(`DELETE /ttp-reports/${t.id}/observables/${o.observable_id}`)).toHaveLength(1);
      expect(remove).toBeDisabled();
    },
  );

  it.each([
    ["an event", "Add an event", "events", "Remove the event"],
    ["evidence", "Add evidence", "evidence", "Remove the evidence"],
  ])(
    "cites %s once when it is picked again before the report reloads (regression: each pick cited it)",
    async (_what, picker, list) => {
      const t = draft();
      const changed = vi.fn(() => new Promise<void>(() => undefined));
      const { api } = openDrawer(t, { [`POST /ttp-reports/:id/${list}`]: {} }, { changed });
      const add = await within(await drawerOf(t)).findByRole("combobox", { name: picker });
      const free = within(add).getAllByRole("option")[1] as HTMLOptionElement;

      fireEvent.change(add, { target: { value: free.value } });
      fireEvent.change(add, { target: { value: free.value } });
      await waitFor(() => expect(changed).toHaveBeenCalled());
      fireEvent.change(add, { target: { value: free.value } });

      expect(api.called(`POST /ttp-reports/${t.id}/${list}`)).toHaveLength(1);
      expect(add).toBeDisabled();
    },
  );

  it.each([
    ["event", "Remove the event", "events", nth(recordedTtp.events, 0).id],
    ["evidence", "Remove the evidence", "evidence", nth(recordedTtp.evidence, 0).id],
  ])(
    "removes a cited %s once when its ✕ is clicked again before the report reloads (regression: the second click got a 404)",
    async (_what, name, list, id) => {
      const t = draft();
      const changed = vi.fn(() => new Promise<void>(() => undefined));
      const { api } = openDrawer(t, { [`DELETE /ttp-reports/:id/${list}/:eid`]: {} }, { changed });
      const remove = nth(within(await drawerOf(t)).getAllByRole("button", { name }), 0);

      fireEvent.click(remove);
      fireEvent.click(remove);
      await waitFor(() => expect(changed).toHaveBeenCalled());
      fireEvent.click(remove);

      expect(api.called(`DELETE /ttp-reports/${t.id}/${list}/${id}`)).toHaveLength(1);
      expect(remove).toBeDisabled();
    },
  );

  it("files a typed value from the picker", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/observables": {} });
    const box = within((await drawerOf(t)).querySelector<HTMLElement>("#ttp-field-source_path")!).getByRole("combobox");
    const obs = observables.find((o) => o.type === "file")!;

    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: obs.value } });
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() =>
      expect(
        api.called(`POST /ttp-reports/${t.id}/observables`).map((c) => (c.body as { field_key: string }).field_key),
      ).toEqual(["source_path"]),
    );
  });

  it("removes a system from its role, then adds one without putting the removed one back (regression)", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "PUT /ttp-reports/:id/systems": {} });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: `Remove ${target.label}` }));
    const source = within(d).getByPlaceholderText("Add a source system");
    fireEvent.focus(source);
    fireEvent.change(source, { target: { value: dc01.label } });
    fireEvent.click(await within(d).findByRole("option", { name: new RegExp(dc01.label) }));

    await waitFor(() =>
      expect(api.called(`PUT /ttp-reports/${t.id}/systems`).map((c) => c.body)).toEqual([
        { systems: [] },
        { systems: [{ system_id: dc01.id, role: "source" }] },
      ]),
    );
  });

  it("applies quick system changes in order, each on top of the last (regression: the second undid the first)", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const t = draft();
    const { api } = openDrawer(t, { "PUT /ttp-reports/:id/systems": async () => (await held, {}) });
    const d = await drawerOf(t);
    const source = within(d).getByPlaceholderText("Add a source system");
    fireEvent.focus(source);
    fireEvent.change(source, { target: { value: dc01.label } });
    fireEvent.click(await within(d).findByRole("option", { name: new RegExp(dc01.label) }));

    fireEvent.click(within(d).getByRole("button", { name: `Remove ${target.label}` }));
    release();

    await waitFor(() => expect(api.called(`PUT /ttp-reports/${t.id}/systems`)).toHaveLength(2));
    expect(api.called(`PUT /ttp-reports/${t.id}/systems`).map((c) => c.body)).toEqual([
      {
        systems: [
          { system_id: target.system_id, role: "target" },
          { system_id: dc01.id, role: "source" },
        ],
      },
      { systems: [{ system_id: dc01.id, role: "source" }] },
    ]);
  });

  it("adds every system of a subnet picked in a field that takes several, each in the field's role", async () => {
    const dmz = subnets.find((n) => n.name === "DMZ")!;
    const t = draft();
    const { api } = openDrawer(t, {
      "PUT /ttp-reports/:id/systems": {},
      "GET /workspaces/:ws/environment/subnets": subnets,
    });
    const box = within(await drawerOf(t)).getByPlaceholderText(`Add a ${field("target").label.toLowerCase()}`);
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "DMZ" } });
    fireEvent.click(await screen.findByRole("option", { name: /^Subnet DMZ/ }));

    const added = systems
      .filter((x) => x.subnet_id === dmz.id && x.id !== target.system_id)
      .map((x) => ({ system_id: x.id, role: "target" }));
    await waitFor(() =>
      expect(api.called(`PUT /ttp-reports/${t.id}/systems`).map((c) => c.body)).toEqual([
        { systems: [{ system_id: target.system_id, role: "target" }, ...added] },
      ]),
    );
  });

  it("offers no more systems for a role that takes one, once it has it", async () => {
    const t = draft({ fields: t0Fields({ target: { multiple: false } }) });
    openDrawer(t);

    expect(
      within((await drawerOf(t)).querySelector<HTMLElement>("#ttp-field-target")!).queryByRole("combobox"),
    ).not.toBeInTheDocument();
  });

  it("saves a choice from a list, and clears it", async () => {
    const t = draft();
    const { api } = openDrawer(t);
    const choice = within(await drawerOf(t)).getByRole("combobox", { name: field("password_protected").label });

    fireEvent.change(choice, { target: { value: "No" } });
    fireEvent.change(choice, { target: { value: "" } });

    await waitFor(() =>
      expect(patches(api, t)).toEqual([
        { template_values: { password_protected: "No" } },
        { template_values: { password_protected: null } },
      ]),
    );
  });

  it("saves a number on blur, only when it changed, with its unit shown", async () => {
    const bytes: FormField = {
      key: "bytes",
      kind: "number",
      label: "Bytes sent",
      unit: "MB",
      requirement: "recommended",
      satisfied: false,
      count: 0,
    };
    const t = draft({ fields: [...recordedTtp.fields, bytes], template_values: { bytes: 412 } });
    const { api } = openDrawer(t);
    const d = await drawerOf(t);
    const box = within(d).getByRole("spinbutton", { name: "Bytes sent" });
    expect(within(d).getByText("MB")).toBeInTheDocument();

    fireEvent.blur(box);
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.blur(box);

    await waitFor(() => expect(patches(api, t)).toEqual([{ template_values: { bytes: null } }]));
  });

  it("saves a number typed into an empty field", async () => {
    const bytes: FormField = {
      key: "bytes",
      kind: "number",
      label: "Bytes sent",
      requirement: "recommended",
      satisfied: false,
      count: 0,
    };
    const t = draft({ fields: [...recordedTtp.fields, bytes] });
    const { api } = openDrawer(t);
    const box = within(await drawerOf(t)).getByRole("spinbutton", { name: "Bytes sent" });

    fireEvent.change(box, { target: { value: "412" } });
    fireEvent.blur(box);

    await waitFor(() => expect(patches(api, t)).toEqual([{ template_values: { bytes: "412" } }]));
  });

  it("autosaves a text field, and saves an emptied one as nothing", async () => {
    const note: FormField = {
      key: "share",
      kind: "text",
      label: "Share path",
      requirement: "recommended",
      satisfied: true,
      count: 1,
    };
    const t = draft({ fields: [...recordedTtp.fields, note], template_values: { share: "D:\\Shares\\Finance" } });
    const { api } = openDrawer(t);
    const box = within(await drawerOf(t)).getByRole("textbox", { name: "Share path" });

    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.blur(box);

    await waitFor(() => expect(patches(api, t)).toEqual([{ template_values: { share: null } }]));
  });

  it.each([
    [{ kind: "event", count: 0, min: 2 }, "0 of 2 events. Add them under Events and evidence below."],
    [
      { kind: "evidence", count: 1, types: ["log", "pcap"] },
      "1 of 1 evidence items (Log, PCAP). Add them under Events and evidence below.",
    ],
    [
      { kind: "evidence", count: 0, types: ["x_custom"] },
      "0 of 1 evidence items (x_custom). Add them under Events and evidence below.",
    ],
    [{ kind: "evidence", count: 0 }, "0 of 1 evidence items. Add them under Events and evidence below."],
    [{ kind: "support", count: 0 }, "0 of 1 events or evidence. Add them under Events and evidence below."],
  ])("counts what a field cites: %j", async (o, text) => {
    const f = { key: "cited", label: "Cited", requirement: "required", satisfied: false, ...o } as FormField;
    const t = draft({ fields: [...recordedTtp.fields, f] });
    openDrawer(t);

    expect(
      within((await drawerOf(t)).querySelector<HTMLElement>("#ttp-field-cited")!).getByText(text),
    ).toBeInTheDocument();
  });

  it("marks the fields of a one-of group and the missing required ones", async () => {
    const cmd = {
      key: "cmd",
      kind: "observable",
      label: "Command line",
      requirement: "required",
      satisfied: false,
      count: 0,
      required_group: "how",
      ioc: true,
    } as FormField;
    const script = {
      key: "script",
      kind: "observable",
      label: "Script",
      requirement: "required",
      satisfied: false,
      covered: true,
      count: 0,
      required_group: "how",
    } as FormField;
    const t = draft({ fields: [...recordedTtp.fields, cmd, script] });
    openDrawer(t);
    const d = await drawerOf(t);
    const cmdEl = d.querySelector<HTMLElement>("#ttp-field-cmd")!;
    const scriptEl = d.querySelector<HTMLElement>("#ttp-field-script")!;

    expect(within(cmdEl).getByText("One of: Command line · Script")).toBeInTheDocument();
    expect(cmdEl).toHaveClass("missing");
    expect(within(cmdEl).getByText("required")).toHaveClass("badge-warn");
    expect(within(cmdEl).getByTitle("Values here are usually IOCs")).toBeInTheDocument();
    expect(scriptEl).not.toHaveClass("missing");
    expect(within(scriptEl).getByText("not needed: another option is filled")).toBeInTheDocument();
    expect(within(d.querySelector<HTMLElement>("#ttp-field-tool")!).getByText("required")).toHaveClass("badge-outline");
  });
});

describe("TTP form: retyping filed observables", () => {
  it("refines a filed observable's subtype in place", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "PATCH /observables/:id": {} });
    const d = await drawerOf(t);
    const chip = within(d)
      .getAllByTitle("Click to change the type")
      .find((c) => c.textContent.includes(supporting.value))!;

    fireEvent.click(within(chip).getByRole("button"));
    fireEvent.change(await screen.findByRole("textbox", { name: "Find a type" }), {
      target: { value: "Internal FQDN" },
    });
    fireEvent.click(screen.getByRole("option", { name: /^Internal FQDN/ }));

    expect(await screen.findByText("Changed to Internal FQDN")).toBeInTheDocument();
    expect(api.called(`PATCH /observables/${supporting.observable_id}`).map((c) => c.body)).toEqual([
      { subtype: "fqdn" },
    ]);
  });

  it("files a supporting value under another type, then unfiles the old one", async () => {
    const t = draft();
    const { api } = openDrawer(t, {
      "POST /ttp-reports/:id/observables": {},
      "DELETE /ttp-reports/:id/observables/:oid": {},
    });
    const d = await drawerOf(t);
    const chip = within(d)
      .getAllByTitle("Click to change the type")
      .find((c) => c.textContent.includes(supporting.value))!;

    fireEvent.click(within(chip).getByRole("button"));
    fireEvent.change(await screen.findByRole("textbox", { name: "Find a type" }), { target: { value: "Domain name" } });
    fireEvent.click(screen.getByRole("option", { name: /^Domain name/ }));

    await waitFor(() =>
      expect(api.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`)).toEqual([
        `POST /ttp-reports/${t.id}/observables`,
        `DELETE /ttp-reports/${t.id}/observables/${supporting.observable_id}`,
      ]),
    );
  });

  it("changes nothing when the same type is picked again", async () => {
    const t = draft();
    const { api } = openDrawer(t);
    const d = await drawerOf(t);
    const chip = within(d.querySelector<HTMLElement>("#ttp-field-tool")!).getByTitle("Click to change the type");

    fireEvent.click(within(chip).getByRole("button"));
    fireEvent.change(await screen.findByRole("textbox", { name: "Find a type" }), { target: { value: tool.label! } });
    fireEvent.click(screen.getAllByRole("option", { name: new RegExp(`^${tool.label!}`) })[0]!);

    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("TTP form: supporting observables, events and evidence", () => {
  it("removes a supporting observable, and adds one", async () => {
    const t = draft();
    const { api } = openDrawer(t, {
      "DELETE /ttp-reports/:id/observables/:oid": {},
      "POST /ttp-reports/:id/observables": {},
    });
    const d = await drawerOf(t);
    const section = within(d).getByText("Supporting observables").closest<HTMLElement>("section")!;

    fireEvent.click(within(section).getAllByRole("button", { name: "Remove" })[0]!);
    const box = within(section).getByPlaceholderText("Add a supporting observable");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "203.0.113.44" } });
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() => expect(api.called(`POST /ttp-reports/${t.id}/observables`)).toHaveLength(1));
    expect(
      api.called(`DELETE /ttp-reports/${t.id}/observables/${supporting.observable_id}`)[0]!.query.get("field_key"),
    ).toBe("");
    expect((api.called(`POST /ttp-reports/${t.id}/observables`)[0]!.body as { field_key: string }).field_key).toBe("");
  });

  it("cites a board event, and removes a cited one", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/events": {}, "DELETE /ttp-reports/:id/events/:eid": {} });
    const d = await drawerOf(t);
    const add = await within(d).findByRole("combobox", { name: "Add an event" });
    const free = within(add).getAllByRole("option")[1] as HTMLOptionElement;
    expect(
      within(add).queryByRole("option", { name: new RegExp(t.events[0]!.description_analyst.slice(0, 20)) }),
    ).not.toBeInTheDocument();

    fireEvent.change(add, { target: { value: free.value } });
    fireEvent.click(within(d).getByRole("button", { name: "Remove the event" }));

    await waitFor(() =>
      expect(api.called(`POST /ttp-reports/${t.id}/events`).map((c) => c.body)).toEqual([{ id: free.value }]),
    );
    expect(api.called(`DELETE /ttp-reports/${t.id}/events/${t.events[0]!.id}`)).toHaveLength(1);
  });

  it("marks an event that came from another board", async () => {
    const t = draft({ events: [{ ...recordedTtp.events[0]!, investigation_id: "inv_other" }] });
    openDrawer(t);

    expect(within(await drawerOf(t)).getByText("from another board")).toBeInTheDocument();
  });

  it("cites board evidence, and removes cited evidence", async () => {
    const t = draft();
    const { api } = openDrawer(t, {
      "POST /ttp-reports/:id/evidence": {},
      "DELETE /ttp-reports/:id/evidence/:eid": {},
    });
    const d = await drawerOf(t);
    const add = await within(d).findByRole("combobox", { name: "Add evidence" });
    const free = within(add).getAllByRole("option")[1] as HTMLOptionElement;

    fireEvent.change(add, { target: { value: free.value } });
    fireEvent.click(within(d).getByRole("button", { name: "Remove the evidence" }));

    await waitFor(() =>
      expect(api.called(`POST /ttp-reports/${t.id}/evidence`).map((c) => c.body)).toEqual([{ id: free.value }]),
    );
    expect(api.called(`DELETE /ttp-reports/${t.id}/evidence/${t.evidence[0]!.id}`)).toHaveLength(1);
  });

  it("names cited evidence by caption, file, text, or id", async () => {
    const e = recordedTtp.evidence[0]!;
    const t = draft({
      evidence: [
        { ...e, id: "ev_a", caption: "", filename: "proxy.log" },
        { ...e, id: "ev_b", caption: "", filename: null, text: "GET /update/stage2.bin" },
        { ...e, id: "ev_c", caption: "", filename: null, text: null },
      ],
    });
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d).getByText("proxy.log")).toBeInTheDocument();
    expect(within(d).getByText("GET /update/stage2.bin")).toBeInTheDocument();
    expect(within(d).getByText("ev_c")).toBeInTheDocument();
  });

  it("offers no events or evidence to cite when all are cited or tombstoned", async () => {
    const t = draft();
    openDrawer(t, {
      "GET /investigations/:id/events": [],
      "GET /investigations/:id/evidence": [{ ...recordedTtp.evidence[0]!, id: "ev_gone", tombstoned: true }],
    });
    const d = await drawerOf(t);
    await waitFor(() => expect(within(d).getByText("Events and evidence")).toBeInTheDocument());

    expect(within(d).queryByRole("combobox", { name: "Add an event" })).not.toBeInTheDocument();
    expect(within(d).queryByRole("combobox", { name: "Add evidence" })).not.toBeInTheDocument();
  });
});

/** The recorded fields with some changed. */
function t0Fields(changes: Record<string, Partial<FormField>>): FormField[] {
  return recordedTtp.fields.map((f) => ({ ...f, ...changes[f.key] }));
}
