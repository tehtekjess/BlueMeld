import { afterEach, describe, expect, it } from "vitest";
import { within } from "@testing-library/react";
import type { MapNode, NodeState } from "../types";
import mapFixture from "../../test/fixtures/api/workspace-map.json";
import copMapFixture from "../../test/fixtures/api/intel-cop-map.json";
import { DEFAULT_LABELS } from "../../test/render";
import { createTip, investigationNouns, placeTip, tooltipHtml, type InvestigationNouns } from "./canvasTooltip";
import { deviceOf } from "./devices";

const nodes = mapFixture.nodes as unknown as MapNode[];
const copNodes = copMapFixture.nodes as unknown as MapNode[];
const dc = nodes.find((n) => n.role === "Domain controller")!;
const red = nodes.find((n) => n.band === "red" && n.band_locked)!;
const guest = nodes.find((n) => n.runs_on_id)!;

/** The tooltip for a node, rendered into a div so it can be read as a user would. */
function tip(n: MapNode, state: NodeState = "untouched", host?: string, nouns?: InvestigationNouns) {
  const div = document.createElement("div");
  div.innerHTML = tooltipHtml(n, state, deviceOf(n), { host, nouns });
  document.body.appendChild(div);
  return div;
}

afterEach(() => document.body.replaceChildren());

describe("the node tooltip", () => {
  it("names the system, its device, role, identifiers, space and state", () => {
    const t = within(tip(dc, "touched"));

    expect(t.getByText(dc.label)).toHaveClass("nm-tip-title");
    expect(t.getByText("Domain controller", { selector: ".nm-tip-device" })).toBeInTheDocument();
    expect(t.getByText("Domain controller", { selector: "div:not(.nm-tip-device)" })).toBeInTheDocument();
    expect(t.getByText((dc.identifiers as string[]).join(" · "))).toBeInTheDocument();
    expect(t.getByText("blue space · touched")).toBeInTheDocument();
  });

  it("counts investigations and events", () => {
    expect(
      within(tip({ ...dc, investigations: 1, events: 3 })).getByText("1 investigation · 3 events"),
    ).toBeInTheDocument();
  });

  it.each([
    [2, 5, "2 investigations · 5 events"],
    [1, undefined, "1 investigation · 0 events"],
    [2, 1, "2 investigations · 1 event"],
  ])("counts %d investigations and %s events", (investigations, events, text) => {
    expect(within(tip({ ...dc, investigations, events })).getByText(text)).toBeInTheDocument();
  });

  it.each([
    [1, 1, "1 case · 1 event"],
    [3, 2, "3 cases · 2 events"],
  ])("counts %d boards and %d events in the organization's words", (investigations, events, text) => {
    const nouns = { one: "case", many: "cases" };
    const div = tip({ ...dc, investigations, events }, "untouched", undefined, nouns);

    expect(within(div).getByText(text)).toBeInTheDocument();
  });

  it("escapes the organization's words, so a label cannot inject markup", () => {
    const div = tip({ ...dc, investigations: 2 }, "untouched", undefined, { one: "<b>x</b>", many: "<i>y</i>" });

    expect(div.querySelector("b, i")).toBeNull();
    expect(within(div).getByText(/^2 <i>y<\/i> · /)).toBeInTheDocument();
  });

  it("leaves out the investigations line for a system in none", () => {
    expect(tip({ ...dc, investigations: 0 }).textContent).not.toMatch(/investigation/);
  });

  it("says since when a contained system is", () => {
    const n = { ...dc, contained_at: "2026-09-21T16:31:40Z", active_again_at: null };

    expect(within(tip(n, "contained")).getByText("blue space · contained since 2026-09-21 16:31Z")).toBeInTheDocument();
  });

  it("says that a contained system was active again, and when", () => {
    const n = { ...dc, contained_at: "2026-09-21T16:31:40Z", active_again_at: "2026-09-21T18:05:00Z" };

    expect(
      within(tip(n, "compromised")).getByText("contained 2026-09-21 16:31Z, active again 2026-09-21 18:05Z"),
    ).toBeInTheDocument();
  });

  it("says nothing of containment for a system compromised and never contained", () => {
    expect(within(tip(dc, "compromised")).queryByText(/^contained/)).not.toBeInTheDocument();
  });

  it("says when the space was set by hand", () => {
    expect(within(tip(red, "contained")).getByText("red space (set by hand) · contained")).toBeInTheDocument();
  });

  it("names the host a guest runs on", () => {
    expect(within(tip(guest, "untouched", "ESX-01")).getByText("runs on ESX-01")).toBeInTheDocument();
  });

  it("shows the identifiers of a COP system, which come as typed values", () => {
    const cop = copNodes.find((n) => n.label === dc.label)!;

    expect(within(tip(cop)).getByText("DC-01 · 10.4.1.5")).toBeInTheDocument();
  });

  it("shows at most four identifiers", () => {
    const many = { ...dc, identifiers: ["a", "b", "c", "d", "e"] };

    expect(within(tip(many)).getByText("a · b · c · d")).toBeInTheDocument();
  });

  it.each([
    ["no identifiers", []],
    ["identifiers missing", undefined],
  ])("leaves out the identifiers line with %s", (_case, identifiers) => {
    expect(tip({ ...dc, identifiers }).querySelector(".nm-tip-ids")).toBeNull();
  });

  it("shows an address that differs from the label", () => {
    expect(within(tip({ ...dc, ip: "10.4.1.99" })).getByText("10.4.1.99")).toHaveClass("mono");
  });

  it.each([
    ["is the label", "DC-01"],
    ["is missing", null],
  ])("leaves out an address that %s", (_case, ip) => {
    expect(tip({ ...dc, ip, identifiers: [] }).querySelector(".mono")).toBeNull();
  });

  it("leaves out the role line for a system without a role", () => {
    expect(within(tip({ ...dc, role: "" })).getAllByText("Domain controller")).toHaveLength(1);
  });

  it("escapes every value, so a label cannot inject markup", () => {
    const label = '<img src=x onerror="alert(1)"> & co';

    const div = tip({ ...dc, label, role: "<b>bold</b>", identifiers: ["<i>x</i>"] });

    expect(div.querySelector("img, b, i")).toBeNull();
    expect(within(div).getByText(label)).toBeInTheDocument();
    expect(within(div).getByText("<b>bold</b>")).toBeInTheDocument();
  });
});

describe("the organization's words for the boards", () => {
  it("reads the labels, in lower case", () => {
    const labels = { ...DEFAULT_LABELS, investigation: "Case", investigations: "Cases" };

    expect(investigationNouns(labels)).toEqual({ one: "case", many: "cases" });
  });

  it("falls back to 'investigation' for blank labels", () => {
    expect(investigationNouns({ ...DEFAULT_LABELS, investigation: "", investigations: "" })).toEqual({
      one: "investigation",
      many: "investigations",
    });
  });
});

describe("placing the tooltip", () => {
  it("is created hidden inside the map", () => {
    const root = document.createElement("div");

    const t = createTip(root);

    expect(t.parentElement).toBe(root);
    expect(t).toHaveClass("nm-tip");
    expect(t).not.toHaveClass("show");
  });

  it.each([
    ["beside the node", [100, 100], { left: "116px", top: "86px" }],
    ["just fitting at the right edge", [764, 100], { left: "780px", top: "86px" }],
    ["inside the right edge", [900, 100], { left: "780px", top: "86px" }],
    ["just fitting at the top", [100, 22], { left: "116px", top: "8px" }],
    ["below the top", [100, 10], { left: "116px", top: "8px" }],
  ] as const)("sits %s and shows", (_case, at, position) => {
    const t = document.createElement("div");

    placeTip(t, { width: 1000, height: 800 }, at);

    expect(t.style.left).toBe(position.left);
    expect(t.style.top).toBe(position.top);
    expect(t).toHaveClass("show");
  });

  it.each([
    ["above the bottom edge, for a system low on the map", 300, "172px"],
    ["from the top of a map it is taller than", 100, "8px"],
  ])("sits %s (regression: its last lines were cut off)", (_case, height, top) => {
    const t = document.createElement("div");
    Object.defineProperty(t, "offsetHeight", { value: 120 });

    placeTip(t, { width: 1000, height }, [100, 280]);

    expect(t.style.top).toBe(top);
  });
});
