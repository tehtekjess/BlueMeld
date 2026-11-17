import { describe, expect, it } from "vitest";
import type { Keyframes, Step } from "../shared/types";
import versionReplay from "../test/fixtures/api/intel-version-replay.json";
import { workspaceKeyframes } from "../shared/replay/replayTestKit";
import { clockText, deviceKey, renderCard } from "./card";

const workspace = workspaceKeyframes();
const version = structuredClone(versionReplay) as unknown as Keyframes;
/** A step on a team's board (management text, evidence), and one from an accepted report. */
const boardStep = (): Step => structuredClone(workspace.steps[0]!);
const reportStep = (): Step => structuredClone(version.steps[0]!);
const withCard = (s: Step, card: Partial<Step["card"]>): Step => ({ ...s, card: { ...s.card, ...card } });

function cardFor(step: Step | null, total = workspace.steps.length, key: HTMLElement | null = null): HTMLElement {
  const card = document.createElement("aside");
  card.append(document.createElement("p")); // whatever was drawn before
  renderCard(card, step, total, key);
  return card;
}

/** The card's details as "term: value" lines. */
const details = (card: HTMLElement) =>
  [...card.querySelectorAll("dt")].map((dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`);

describe("standalone replay clock", () => {
  it.each<[string, number, Step | null, string]>([
    ["before the first step", 0, null, "Step 0 of 3    "],
    [
      "on a step, to its precision, with the time since the first",
      2,
      { ...boardStep(), t: "2026-09-21T14:31:07Z", elapsed_s: 1947 },
      "Step 2 of 3  2026-09-21 14:31:07Z  T+32m 27s",
    ],
    [
      "on a step to the hour, days in",
      3,
      { ...withCard(boardStep(), { precision: "hour" }), t: "2026-09-23T09:14:55Z", elapsed_s: 155775 },
      "Step 3 of 3  2026-09-23 09:00Z  T+1d 19h",
    ],
    ["on a step of unknown time", 1, { ...boardStep(), t: null, elapsed_s: null }, "Step 1 of 3  time unknown  "],
  ])("reads %s", (_name, index, step, text) => {
    expect(clockText(index, 3, step)).toBe(text);
  });
});

describe("standalone replay card", () => {
  it.each([
    [2, "2 steps"],
    [12, "12 steps"],
  ])("before the first step, says how to start a replay of %i steps", (total, title) => {
    const card = cardFor(null, total);

    expect(card.querySelector(".sr-kind")).toHaveTextContent("Ready");
    expect(card.querySelector(".sr-title")).toHaveTextContent(title);
    expect(card).toHaveTextContent("Press play (space) to watch what happened, in order.");
  });

  it("before the first step, counts a replay of one step as '1 step' (regression KD-46)", () => {
    const card = cardFor(null, 1);

    expect(card.querySelector(".sr-title")).toHaveTextContent(/^1 step$/);
  });

  it("tells a step's kind, title, text and evidence, replacing what was there", () => {
    const s = boardStep();

    const card = cardFor(s);

    expect(card.querySelector(".sr-kind")).toHaveTextContent(new RegExp(`^${s.card.kind}$`));
    expect(card.querySelector(".sr-title")).toHaveTextContent(s.card.title);
    expect(card.querySelector(".sr-text")).toHaveTextContent(s.card.management_text);
    expect(card).toHaveTextContent(`Evidence: ${s.card.evidence_thumbs.map((t) => t.caption).join("; ")}`);
    expect(card.children[0]).toHaveClass("sr-kind");
  });

  it("counts the events a step groups", () => {
    const card = cardFor(withCard(boardStep(), { event_count: 3 }));

    expect(card.querySelector(".sr-kind")).toHaveTextContent(`${boardStep().card.kind} · 3 events`);
  });

  it("leaves out the text and evidence a step does not have", () => {
    const card = cardFor(withCard(boardStep(), { management_text: "", evidence_thumbs: [] }));

    expect(card.querySelector(".sr-text")).toBeNull();
    expect(card).not.toHaveTextContent("Evidence:");
  });

  it("lists the technique, the report, the actor and the account used", () => {
    const s = reportStep();
    const { technique, ttp, threat_actor, actor } = s.card;

    const card = cardFor({ ...s, t: "2026-09-21T15:47:19Z" });

    expect(details(card)).toEqual([
      `Technique: ${technique!.id} ${technique!.gloss}`,
      `Report: ${ttp!.key} v${ttp!.version}`,
      `Actor: ${threat_actor}`,
      `Who: ${actor}`,
      "When: 2026-09-21 15:47:19Z",
    ]);
  });

  it("lists only the time for a step with no report, and no account when it is the actor", () => {
    const s = withCard(reportStep(), { technique: null, ttp: undefined, threat_actor: null, actor: null });
    const same = withCard(reportStep(), {
      ttp: { ...reportStep().card.ttp!, version: null },
      actor: reportStep().card.threat_actor!,
    });

    expect(details(cardFor({ ...s, t: null }))).toEqual(["When: time unknown"]);
    expect(details(cardFor(same))).not.toContainEqual(expect.stringMatching(/^Who/));
    expect(details(cardFor(same))).toContainEqual(`Report: ${same.card.ttp!.key}`);
  });

  it("puts the device key at the card's foot", () => {
    const key = deviceKey(workspace.nodes)!;

    const card = cardFor(null, 1, key);

    expect(card.lastElementChild).toBe(key);
  });
});

describe("standalone replay device key", () => {
  it("lists the device types on the map, each with its icon", () => {
    const key = deviceKey(workspace.nodes)!;

    expect(key).toHaveAttribute("aria-label", "Device key");
    expect(key.querySelector(".dev-strip-title")).toHaveTextContent("Devices");
    expect(key.querySelectorAll(".dev-strip-item svg").length).toBe(key.querySelectorAll(".dev-strip-item").length);
    expect(key.querySelectorAll(".dev-strip-item").length).toBeGreaterThan(0);
  });

  it("is left out for a map with no systems", () => {
    expect(deviceKey([])).toBeNull();
  });
});
