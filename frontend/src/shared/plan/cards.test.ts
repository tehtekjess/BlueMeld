import { describe, expect, it } from "vitest";
import type { Card, CardKind, Evidence } from "@shared/types";
import recorded from "../../test/fixtures/api/investigation-cards.json";
import { nth } from "../../test/render";
import { cardChoices, cardWords } from "./cards";

const SAMPLE = nth(recorded as unknown as Card[], 0);
const EVIDENCE = (recorded as unknown as Card[]).find((c) => c.evidence)!.evidence!;

function card(o: Partial<Card> = {}): Card {
  return { ...SAMPLE, id: "crd_1", kind: "note", body: "Two people opened it.", evidence: null, meta: {}, ...o };
}

function evidence(o: Partial<Evidence> = {}): Evidence {
  return { ...EVIDENCE, caption: "", filename: null, ...o };
}

describe("What a card says in a few words", () => {
  it.each([
    { what: "its text", c: card(), says: "Two people opened it." },
    { what: "its text on one line", c: card({ body: " One\n\n  two " }), says: "One two" },
    {
      what: "what its evidence is said to be, before the log it is",
      c: card({ body: "2026-09-20T10:00:00Z proxy", evidence: evidence({ caption: "The first call" }) }),
      says: "The first call",
    },
    {
      what: "its file's name, when there is nothing else",
      c: card({ body: "", evidence: evidence({ filename: "mail.eml" }) }),
      says: "mail.eml",
    },
    { what: "that it has no text", c: card({ body: " " }), says: "No text" },
  ])("is $what", ({ c, says }) => {
    expect(cardWords(c)).toBe(says);
  });

  it("is cut where it is long", () => {
    const words = cardWords(card({ body: "x".repeat(500) }));
    expect(words).toBe(`${"x".repeat(140)}…`);
  });
});

describe("The cards to choose from", () => {
  it("are the newest first, each with what it is, and who posted it when", () => {
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const shared = { author_name: "Lee Park", created_at: at };
    const cards = [
      card({ ...shared, id: "a" }),
      card({ ...shared, id: "b", kind: "query", meta: { platform: "Splunk" } }),
      card({ ...shared, id: "c", kind: "image", author_name: null }),
    ];

    expect(cardChoices(cards).map(({ id, hint }) => ({ id, hint }))).toEqual([
      { id: "c", hint: "Screenshot · 3h ago" },
      { id: "b", hint: "Query · Splunk · Lee Park · 3h ago" },
      { id: "a", hint: "Note · Lee Park · 3h ago" },
    ]);
  });

  it.each([
    { kind: "system", offered: false },
    { kind: "coach", offered: false },
    { kind: "excerpt", offered: true },
    { kind: "check", offered: true },
    { kind: "event", offered: true },
    { kind: "intel", offered: true },
  ] as { kind: CardKind; offered: boolean }[])("offer $kind: $offered", ({ kind, offered }) => {
    expect(cardChoices([card({ kind })])).toHaveLength(offered ? 1 : 0);
  });
});
