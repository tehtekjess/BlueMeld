import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { makeMe, mockApi, renderPage } from "../../test/render";
import report from "../../test/fixtures/api/ttp-report.json";
import version from "../../test/fixtures/api/management-version.json";
import type { Evidence, FormField, TTPReport, TTPSnapshot } from "../types";
import { fmtUtc } from "../format";
import { evidenceDownloadUrl, evidenceUrl } from "../board/evidence";
import { TTPView, type TTPViewProps } from "./TTPView";

const ttp = report as unknown as TTPReport;
const evidence = ttp.evidence[0]!;
const event = ttp.events[0]!;
const fieldObservable = ttp.observables.find((o) => o.field_key)!;
const system = ttp.systems[0]!;
const image: Evidence = { ...evidence, id: "ev_img", kind: "image", caption: "Archive window", mime: "image/png" };
const file: Evidence = { ...evidence, id: "ev_file", kind: "file", caption: "", filename: "f.7z", text: null };
const me = makeMe({ org: { labels: { ...makeMe().org.labels, management: "Leadership", intel_cell: "Fusion cell" } } });

function renderView(props: Partial<TTPViewProps> & { ttp?: TTPReport | TTPSnapshot } = {}) {
  mockApi({});
  return renderPage(<TTPView ttp={ttp} {...props} />, { me });
}

/** A section by its heading. */
function section(title: string | RegExp): HTMLElement {
  const heading = screen.getByRole("heading", { name: title });
  return heading.closest("section")!;
}

const headings = () => screen.getAllByRole("heading").map((h) => h.firstChild?.textContent?.trim());

describe("TTP view head", () => {
  it("shows the technique, the actor, when, the confidence and the TLP", () => {
    renderView();

    expect(screen.getByTitle(ttp.technique!.gloss)).toHaveTextContent(`${ttp.technique!.id} ${ttp.technique!.name}`);
    expect(screen.getByText(ttp.threat_actor!.name)).toBeInTheDocument();
    const head = document.querySelector<HTMLElement>(".ttpview-head")!;
    expect(within(head).getByText(`${ttp.confidence} confidence`)).toBeInTheDocument();
    expect(within(head).getByText(`TLP:${ttp.tlp}`)).toBeInTheDocument();
    expect(within(head).getByText(fmtUtc(ttp.first_seen, ttp.precision))).toBeInTheDocument();
  });

  it("shows when a behaviour started and ended", () => {
    const last = "2026-09-22T09:00:00Z";

    renderView({ ttp: { ...ttp, last_seen: last } });

    expect(
      screen.getByText(`${fmtUtc(ttp.first_seen, ttp.precision)} → ${fmtUtc(last, ttp.precision)}`),
    ).toBeInTheDocument();
  });

  it("says the time is unknown without a first sighting", () => {
    renderView({ ttp: { ...ttp, first_seen: null, last_seen: null } });

    expect(screen.getByText("time unknown")).toBeInTheDocument();
  });

  it("opens the actor from its badge", () => {
    const onActor = vi.fn();
    renderView({ onActor });

    fireEvent.click(screen.getByRole("button", { name: new RegExp(ttp.threat_actor!.name) }));

    expect(onActor).toHaveBeenCalledWith(ttp.threat_actor!.id);
  });

  it("says when there is no actor yet", () => {
    renderView({ ttp: { ...ttp, threat_actor: null }, onActor: vi.fn() });

    expect(screen.getByText("No actor")).toBeInTheDocument();
  });

  it("shows no TLP on a released snapshot, which has none", () => {
    renderView({ ttp: version.snapshot as unknown as TTPSnapshot, audience: "management" });

    expect(screen.queryByText(/^TLP:/)).not.toBeInTheDocument();
  });
});

describe("TTP view for the team", () => {
  it("shows every section in order", () => {
    renderView({ ttp: { ...ttp, intel_assessment: "Matches INVOICE SPIDER tooling." } });

    expect(headings()).toEqual([
      "Behavior",
      "Fusion cell assessment",
      "Technique details",
      "Systems",
      "Observables",
      "Supporting events",
      "Evidence",
      "Investigations",
    ]);
  });

  it("leaves out the hidden sections", () => {
    renderView({ hide: ["fields", "evidence", "investigations"] });

    expect(headings()).toEqual(["Behavior", "Systems", "Observables", "Supporting events"]);
  });

  it("shows the behaviour and the text drafted for Management", () => {
    renderView();

    expect(within(section("Behavior")).getByText(ttp.behavior)).toBeInTheDocument();
    expect(within(section("Behavior")).getByText("For leadership")).toBeInTheDocument();
    expect(within(section("Behavior")).getByText(ttp.management_text)).toBeInTheDocument();
  });

  it("asks for what is not written yet", () => {
    renderView({ ttp: { ...ttp, behavior: "", management_text: "" } });

    expect(within(section("Behavior")).getByText("Describe the behavior.")).toBeInTheDocument();
    expect(
      within(section("Behavior")).getByText("Not written yet (the team drafts it; the Fusion cell lead finalizes)."),
    ).toBeInTheDocument();
  });

  it("shows the caller's controls in a section heading", () => {
    renderView({ sectionExtra: { summary: <button>Edit behavior</button> } });

    expect(within(section(/^Behavior/)).getByRole("button", { name: "Edit behavior" })).toBeInTheDocument();
  });

  it.each([
    [
      "an assessment",
      { intel_assessment: "Matches known tooling.", attribution_rationale: "" },
      "Matches known tooling.",
    ],
    ["an attribution rationale", { intel_assessment: "", attribution_rationale: "Same C2 range." }, "Same C2 range."],
  ])("shows the Intel cell's assessment when it has %s", (_case, over, text) => {
    renderView({ ttp: { ...ttp, ...over } });

    expect(within(section("Fusion cell assessment")).getByText(text)).toBeInTheDocument();
  });

  it("leaves out the assessment until one is written", () => {
    renderView({ ttp: { ...ttp, intel_assessment: "", attribution_rationale: "" } });

    expect(screen.queryByRole("heading", { name: /assessment/ })).not.toBeInTheDocument();
  });

  it("lists the systems by role and opens one", () => {
    const onSystem = vi.fn();
    renderView({ onSystem });

    fireEvent.click(within(section(/^Systems/)).getByRole("button", { name: system.label }));

    expect(within(section(/^Systems/)).getByText(system.role!)).toHaveClass("label");
    expect(onSystem).toHaveBeenCalledWith(system.system_id);
  });

  it.each([
    ["systems", { systems: [] }, /^Systems/],
    ["observables", { observables: [] }, /^Observables/],
    ["events", { events: [] }, /^Supporting events/],
  ])("says when there are no %s yet", (_case, over, title) => {
    renderView({ ttp: { ...ttp, ...over } });

    expect(within(section(title)).getByText("Nothing yet.")).toBeInTheDocument();
  });

  it("lists the observables filling a field first, then the supporting ones", () => {
    renderView();

    const rows = within(section(/^Observables/)).getAllByRole("row");
    expect(rows[0]).toHaveTextContent(fieldObservable.field_label);
    expect(rows.at(-1)).toHaveTextContent("Supporting");
  });

  it("opens an observable from the list", () => {
    const onObservable = vi.fn();
    renderView({ onObservable });

    fireEvent.click(within(section(/^Observables/)).getByRole("button", { name: new RegExp(fieldObservable.value) }));

    expect(onObservable).toHaveBeenCalledWith(fieldObservable);
  });

  it("shows each event with the evidence it cites and the caller's controls", () => {
    renderView({ eventExtra: (id) => <button>Unlink {id}</button> });

    const events = section(/^Supporting events/);
    expect(within(events).getByTitle(evidence.id)).toHaveTextContent("E1");
    expect(within(events).getByText(`${event.confidence} confidence`)).toBeInTheDocument();
    expect(within(events).getByRole("button", { name: `Unlink ${event.id}` })).toBeInTheDocument();
  });

  it("marks evidence an event cites that the report doesn't hold", () => {
    renderView({ ttp: { ...ttp, events: [{ ...event, evidence_ids: ["ev_elsewhere"] }] } });

    expect(within(section(/^Supporting events/)).getByTitle("ev_elsewhere")).toHaveTextContent("E?");
  });

  it("lists the investigations and opens one", () => {
    const onInvestigation = vi.fn();
    const inv = ttp.investigations[0]!;
    renderView({ onInvestigation });

    fireEvent.click(within(section(/^Investigations/)).getByRole("button", { name: `#${inv.number} ${inv.title}` }));

    expect(onInvestigation).toHaveBeenCalledWith(inv.id);
  });

  it("lists the investigations as text when they can't be opened", () => {
    const inv = ttp.investigations[0]!;

    renderView({ ttp: { ...ttp, investigations: [{ ...inv, status: "" }] } });

    expect(within(section(/^Investigations/)).getByRole("listitem")).toHaveTextContent(`#${inv.number} ${inv.title}`);
    expect(within(section(/^Investigations/)).queryByRole("button")).not.toBeInTheDocument();
  });

  it("leaves out the investigations when there are none", () => {
    renderView({ ttp: { ...ttp, investigations: [] } });

    expect(screen.queryByRole("heading", { name: /^Investigations/ })).not.toBeInTheDocument();
  });
});

describe("technique details", () => {
  const field = (over: Partial<FormField>): FormField => ({
    key: "k",
    label: "A field",
    kind: "text",
    requirement: "recommended",
    satisfied: false,
    count: 0,
    ...over,
  });

  function renderFields(fields: FormField[], extra: Partial<TTPReport> = {}, audience?: TTPViewProps["audience"]) {
    renderView({ ttp: { ...ttp, fields, ...extra }, audience });
    return section("Technique details");
  }

  it("lists the template's fields with what the report holds", () => {
    const details = renderFields(ttp.fields);

    expect(within(details).getByText(fieldObservable.value)).toBeInTheDocument();
    expect(within(details).getByText(ttp.template_values.password_protected as string)).toBeInTheDocument();
    expect(within(details).queryByText(/support/i)).not.toBeInTheDocument();
  });

  it("flags a required field that is missing", () => {
    const details = renderFields([field({ label: "Archive path", requirement: "required" })]);

    expect(within(details).getByText("required")).toHaveClass("badge-warn");
    expect(within(details).getByText("—")).toBeInTheDocument();
  });

  it("does not flag a required field another field of its group covers", () => {
    const details = renderFields([
      field({ key: "a", label: "Hash", requirement: "required", required_group: "file", satisfied: true }),
      field({ key: "b", label: "Path", requirement: "required", required_group: "file" }),
    ]);

    expect(within(details).queryByText("required")).not.toBeInTheDocument();
  });

  it.each([
    ["a number with its unit", field({ key: "size", kind: "number", unit: "MB" }), { size: 412 }, "412 MB"],
    ["a number without a unit", field({ key: "size", kind: "number" }), { size: 0 }, "0"],
    ["a choice", field({ key: "pw", kind: "enum" }), { pw: "Yes" }, "Yes"],
    ["a count of events", field({ kind: "event", count: 3 }), {}, "3"],
    ["a count of evidence", field({ kind: "evidence", count: 2 }), {}, "2"],
  ])("shows %s", (_case, f, values, shown) => {
    const details = renderFields([f], { template_values: values });

    expect(within(details).getByText(shown)).toBeInTheDocument();
  });

  it.each([
    ["an empty value", { k: "" }],
    ["a null value", { k: null }],
    ["no template values", undefined],
  ])("shows a dash for %s", (_case, values) => {
    const details = renderFields([field({})], { template_values: values });

    expect(within(details).getByText("—")).toBeInTheDocument();
  });

  it("opens a system that fills a field", () => {
    const onSystem = vi.fn();
    renderView({
      ttp: { ...ttp, fields: [field({ kind: "system", role: system.role as FormField["role"] })] },
      onSystem,
    });

    fireEvent.click(within(section("Technique details")).getByRole("button", { name: system.label }));

    expect(onSystem).toHaveBeenCalledWith(system.system_id);
  });

  it("opens an observable that fills a field", () => {
    const onObservable = vi.fn();
    renderView({
      ttp: { ...ttp, fields: [field({ key: fieldObservable.field_key, kind: "observable" })] },
      onObservable,
    });

    fireEvent.click(
      within(section("Technique details")).getByRole("button", { name: new RegExp(fieldObservable.value) }),
    );

    expect(onObservable).toHaveBeenCalledWith(fieldObservable);
  });

  it("shows Management only the fields that hold something, without their state", () => {
    const details = renderFields(
      [
        field({ key: "pw", label: "Password protected", kind: "enum" }),
        field({ label: "Empty", requirement: "required" }),
      ],
      { template_values: { pw: "Yes" } },
      "management",
    );

    expect(within(details).getByText("Password protected")).toBeInTheDocument();
    expect(within(details).queryByText("Empty")).not.toBeInTheDocument();
    expect(within(details).queryByText("required")).not.toBeInTheDocument();
  });

  it.each([
    ["no fields", []],
    ["a snapshot frozen before fields", undefined],
  ])("leaves out the section with %s", (_case, fields) => {
    renderView({ ttp: { ...ttp, fields } as unknown as TTPSnapshot });

    expect(screen.queryByRole("heading", { name: "Technique details" })).not.toBeInTheDocument();
  });
});

describe("evidence", () => {
  it("numbers the evidence and shows its excerpt, hash and type to the team", () => {
    renderView();

    const item = within(section(/^Evidence/)).getByRole("listitem");
    expect(item).toHaveTextContent(`E1${evidence.caption}`);
    expect(item).toHaveTextContent(`sha256 ${evidence.sha256.slice(0, 20)}…`);
    expect(within(item).getByText("EDR")).toHaveClass("badge");
  });

  it.each([
    [true, 1],
    [false, 0],
  ])("tells the team which evidence Management can see (%s)", (visible, badges) => {
    renderView({ ttp: { ...ttp, evidence: [{ ...evidence, management_visible: visible }] } });

    expect(within(section(/^Evidence/)).queryAllByText("management-visible")).toHaveLength(badges);
  });

  it("offers a download for a file or excerpt", () => {
    renderView({ ttp: { ...ttp, evidence: [file] } });

    expect(within(section(/^Evidence/)).getByRole("link", { name: "Download" })).toHaveAttribute(
      "href",
      evidenceDownloadUrl(file.id),
    );
  });

  it("shows a screenshot as a thumbnail that opens full size", () => {
    renderView({ ttp: { ...ttp, evidence: [image] } });

    const thumb = within(section(/^Evidence/)).getByRole("img", { name: "Archive window" });
    expect(thumb).toHaveAttribute("src", evidenceUrl(image.id));
    expect(within(section(/^Evidence/)).queryByRole("link", { name: "Download" })).not.toBeInTheDocument();
  });

  it("shows tombstoned evidence without a thumbnail or a download", () => {
    renderView({ ttp: { ...ttp, evidence: [{ ...image, tombstoned: true }] } });

    const item = within(section(/^Evidence/)).getByRole("listitem");
    expect(item).toHaveClass("tombstoned");
    expect(item).toHaveTextContent("· tombstoned");
    expect(within(item).queryByRole("img")).not.toBeInTheDocument();
  });

  it.each([
    ["its caption", { caption: "A caption", filename: "a.log" }, "A caption"],
    ["its file name", { caption: "", filename: "a.log" }, "a.log"],
    ["'Pasted excerpt' for text", { caption: "", filename: null, kind: "text" }, "Pasted excerpt"],
    ["its id otherwise", { caption: "", filename: null, kind: "file", id: "ev_x" }, "ev_x"],
  ] as const)("names evidence by %s", (_case, over, name) => {
    renderView({ ttp: { ...ttp, evidence: [{ ...evidence, ...over }] } });

    expect(within(section(/^Evidence/)).getByRole("listitem")).toHaveTextContent(name);
  });

  it("shows a type it doesn't know by its code", () => {
    renderView({ ttp: { ...ttp, evidence: [{ ...evidence, evidence_type: "netflow" }] } });

    expect(within(section(/^Evidence/)).getByText("netflow")).toHaveClass("badge");
  });

  it("says when there is no evidence", () => {
    renderView({ ttp: { ...ttp, evidence: [] } });

    expect(within(section(/^Evidence/)).getByText("Nothing yet.")).toBeInTheDocument();
  });
});

describe("TTP view for Management", () => {
  const released = (e: Evidence) => (e.management_visible ? evidenceDownloadUrl(e.id) : null);

  it("uses Management's words for the sections", () => {
    renderView({ audience: "management", hide: ["fields"] });

    expect(headings()).toEqual([
      "What happened",
      "Systems",
      "Indicators and details",
      "Timeline",
      "Supporting evidence",
      "Investigations",
    ]);
  });

  it("leads with the text for Management", () => {
    renderView({ audience: "management" });

    expect(within(section("What happened")).getByText(ttp.management_text)).toHaveClass("rview-lead");
    expect(screen.queryByText(ttp.behavior)).not.toBeInTheDocument();
  });

  it("says when there is no text for Management", () => {
    renderView({ audience: "management", ttp: { ...ttp, management_text: "" } });

    expect(within(section("What happened")).getByText("Nothing yet.")).toBeInTheDocument();
  });

  it("shows a plain timeline", () => {
    renderView({ audience: "management" });

    const timeline = section(/^Timeline/);
    expect(within(timeline).getByText(fmtUtc(event.occurred_at, event.precision))).toBeInTheDocument();
    expect(within(timeline).getByText(event.description_management!)).toBeInTheDocument();
  });

  it("uses the team's description in the timeline when there is none for Management", () => {
    renderView({ audience: "management", ttp: { ...ttp, events: [{ ...event, description_management: "" }] } });

    expect(within(section(/^Timeline/)).getByText(event.description_analyst)).toBeInTheDocument();
  });

  it("offers released evidence, without the excerpt or the visibility badge", () => {
    const visible: Evidence = { ...file, management_visible: true, text: "secret excerpt" };

    renderView({ audience: "management", evidenceHref: released, ttp: { ...ttp, evidence: [visible] } });

    const item = within(section(/^Supporting evidence/)).getByRole("listitem");
    expect(within(item).getByRole("link", { name: "Download" })).toBeInTheDocument();
    expect(item).not.toHaveTextContent("secret excerpt");
    expect(item).not.toHaveTextContent("management-visible");
  });

  it("marks evidence that was not released", () => {
    renderView({
      audience: "management",
      evidenceHref: released,
      ttp: { ...ttp, evidence: [{ ...file, management_visible: false }] },
    });

    expect(within(section(/^Supporting evidence/)).getByText("not released")).toBeInTheDocument();
  });

  it("says when no evidence was released", () => {
    renderView({ audience: "management", ttp: { ...ttp, evidence: [] } });

    expect(
      within(section(/^Supporting evidence/)).getByText("No evidence was released with this report."),
    ).toBeInTheDocument();
  });
});
