import { describe, expect, it } from "vitest";
import type { TechQuestion } from "@shared/types";
import { techQuestion, techSource, techStep } from "../../test/investigationPlan";
import { nth } from "../../test/render";
import { draftOf, edited, sentTech, type TechEdit } from "./techDraft";
import { broughtIn, changedMeanwhile } from "./techMeanwhile";

const ZIP = techStep({ id: "pst_zip", what: "ext:zip", looking_for: "Archives" });
const RAR = techStep({ id: "pst_rar", what: "ext:rar", looking_for: "More archives" });
const EDR = techSource({ id: "psc_edr", name: "EDR", steps: [ZIP, RAR] });
const MAIL = techSource({ id: "psc_mail", name: "Mail", gap: "7 days only", steps: [] });
/** The technical question as it was when its editor opened. */
const OPENED = techQuestion({ id: "prw_1", text: "Any archives?", why: "They pack", sources: [EDR, MAIL] });

/** It as somebody else saved it. */
function saved(o: Partial<TechQuestion>): TechQuestion {
  return { ...OPENED, version: 2, ...o };
}

function mine(...edits: TechEdit[]) {
  return edits.reduce(edited, draftOf(OPENED));
}

/** What would be sent of the edit once what somebody else saved is brought in. */
function merged(now: TechQuestion, ...edits: TechEdit[]) {
  return sentTech(broughtIn(OPENED, now, mine(...edits)));
}

const renameEdr = (name: string): TechEdit => ({ do: "source", source: "psc_edr", set: { name } });
const rewriteZip = (what: string): TechEdit => ({ do: "step", source: "psc_edr", step: "pst_zip", set: { what } });

describe("An edit, with what somebody saved meanwhile brought in", () => {
  it("takes their change to what wasn't changed here, and keeps what was", () => {
    const now = saved({ text: "Any archives, anywhere?", why: "Theirs", ttps: [{ id: "T1074", name: null }] });

    const sent = merged(now, { do: "words", set: { why: "Mine" } });

    expect([sent.text, sent.why, sent.ttps]).toEqual(["Any archives, anywhere?", "Mine", ["T1074"]]);
  });

  it("merges a source and its queries part by part", () => {
    const now = saved({
      sources: [{ ...EDR, gap: "No sensor", steps: [{ ...ZIP, what: "theirs", looking_for: "Theirs" }, RAR] }, MAIL],
    });

    const sent = merged(now, renameEdr("My EDR"), rewriteZip("mine"));

    expect(nth(sent.sources, 0)).toEqual({
      id: "psc_edr",
      name: "My EDR",
      gap: "No sensor",
      steps: [
        { id: "pst_zip", what: "mine", looking_for: "Theirs" },
        { id: "pst_rar", what: "ext:rar", looking_for: "More archives" },
      ],
    });
  });

  it("gains the sources and queries they added", () => {
    const query = techStep({ id: "pst_new", what: "ext:7z", looking_for: "" });
    const proxy = techSource({ id: "psc_proxy", name: "Proxy", steps: [] });
    const now = saved({ sources: [proxy, { ...EDR, steps: [query, ZIP, RAR] }, MAIL] });

    const sent = merged(now, rewriteZip("mine"), { do: "add source" });

    expect(sent.sources.map((s) => s.id)).toEqual(["psc_edr", "psc_mail", "psc_proxy"]);
    expect(nth(sent.sources, 0).steps.map((k) => k.id)).toEqual(["pst_zip", "pst_rar", "pst_new"]);
  });

  it("loses the sources and queries they took out, unless they were changed here: then they are new ones", () => {
    const now = saved({ sources: [{ ...MAIL, steps: [] }] });

    expect(merged(now).sources.map((s) => s.id)).toEqual(["psc_mail"]);
    expect(merged(now, rewriteZip("mine")).sources).toEqual([
      {
        name: "EDR",
        gap: "",
        steps: [
          { what: "mine", looking_for: "Archives" },
          { what: "ext:rar", looking_for: "More archives" },
        ],
      },
      { id: "psc_mail", name: "Mail", gap: "7 days only", steps: [] },
    ]);
    const withoutZip = saved({ sources: [{ ...EDR, steps: [RAR] }, MAIL] });
    expect(nth(merged(withoutZip).sources, 0).steps.map((k) => k.id)).toEqual(["pst_rar"]);
    expect(nth(merged(withoutZip, rewriteZip("mine")).sources, 0).steps).toEqual([
      { what: "mine", looking_for: "Archives" },
      { id: "pst_rar", what: "ext:rar", looking_for: "More archives" },
    ]);
  });

  it("still leaves out what was taken out here, whatever they did to it", () => {
    const now = saved({ sources: [{ ...EDR, name: "Theirs", steps: [{ ...ZIP, what: "theirs" }, RAR] }, MAIL] });

    const sent = merged(
      now,
      { do: "drop source", source: "psc_mail" },
      { do: "drop step", source: "psc_edr", step: "pst_zip" },
    );

    expect(sent.sources).toEqual([
      {
        id: "psc_edr",
        name: "Theirs",
        gap: "",
        steps: [{ id: "pst_rar", what: "ext:rar", looking_for: "More archives" }],
      },
    ]);
  });

  it("keeps what was added here", () => {
    const added = mine({ do: "add source" });
    const { key } = nth(added.sources, -1);
    const draft = edited(added, { do: "source", source: key, set: { name: "Proxy" } });

    const sent = sentTech(broughtIn(OPENED, saved({ why: "Theirs" }), draft));

    expect(nth(sent.sources, -1)).toEqual({ name: "Proxy", gap: "", steps: [] });
  });
});

describe("What somebody changed meanwhile", () => {
  it("is nothing when only the version differs", () => {
    expect(changedMeanwhile(OPENED, saved({}), mine(rewriteZip("mine")))).toEqual([]);
  });

  it("is each part of it, saying which were changed here too", () => {
    const now = saved({
      text: "Any archives, anywhere?",
      why: "Theirs",
      ttps: [{ id: "T1074", name: null }],
      sources: [{ ...EDR, steps: [{ ...ZIP, what: "theirs" }, RAR] }, MAIL],
    });

    const changes = changedMeanwhile(OPENED, now, mine({ do: "words", set: { why: "Mine" } }));

    expect(changes.map((c) => [c.part, c.before, c.after, c.yours])).toEqual([
      ["The technical question", "Any archives?", "Any archives, anywhere?", false],
      ["Why it is asked", "They pack", "Theirs", true],
      ["TTPs", "", "T1074", false],
      ["Query or action on EDR", "ext:zip\nLooking for: Archives", "theirs\nLooking for: Archives", false],
    ]);
  });

  it("is what they added and what they took out, with what was missing from a source", () => {
    const now = saved({ sources: [EDR, techSource({ id: "psc_proxy", name: "Proxy", steps: [] })] });

    const changes = changedMeanwhile(OPENED, now, mine());

    expect(changes.map((c) => [c.part, c.before, c.after])).toEqual([
      ["Source", "Mail\nMissing: 7 days only", ""],
      ["Source", "", "Proxy"],
    ]);
  });

  it("is what goes when this is saved, as it was taken out here: a query they changed, and its result", () => {
    const theirs = { ...ZIP, what: "theirs", outcome: "found" as const };
    const now = saved({ sources: [{ ...EDR, steps: [theirs, RAR] }, MAIL] });

    const took = changedMeanwhile(OPENED, now, mine({ do: "drop step", source: "psc_edr", step: "pst_zip" }));
    const kept = changedMeanwhile(OPENED, now, mine());

    expect(took.map((c) => [c.part, c.yours, c.out])).toEqual([
      ["Query or action on EDR", false, true],
      ["Result on EDR", false, true],
    ]);
    expect(kept.map((c) => c.out)).toEqual([false, false]);
  });

  it("is a result they recorded, and not that of a query they added", () => {
    const ran = techStep({ id: "pst_new", what: "ext:7z", looking_for: "", outcome: "found", note: "One" });
    const found = { ...ZIP, outcome: "found" as const, note: "Three archives" };
    const now = saved({ sources: [{ ...EDR, steps: [found, RAR, ran] }, MAIL] });

    const changes = changedMeanwhile(OPENED, now, mine(rewriteZip("mine")));

    expect(changes.map((c) => [c.part, c.before, c.after, c.yours])).toEqual([
      ["Query or action on EDR", "", "ext:7z", false],
      ["Result on EDR", "Not started", "Found something\nThree archives", false],
    ]);
  });
});
