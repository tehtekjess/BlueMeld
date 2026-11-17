import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CoachText } from "./CoachText";
import { namedPattern, type CoachLinks, type CoachRef } from "./coachLinks";

const CARD = "crd_01M78R705VZ6G7T92P8WHKMBFS";
const EVENT = "evt_01M7B50VWP9F1P4C5J8Z6CZ7N1";
const EVIDENCE = "ev_01M78R6ZVVGAFNHSVNGD2V7KH9";
const LOOSE_EVIDENCE = "ev_01M78R6ZVVGAFNHSVNGD2V7XXX";

/** The board's links: its cards, events and evidence, and its values and reports, with `more` values. */
function links(more: readonly (readonly [string, CoachRef])[] = []): CoachLinks {
  const named = new Map<string, CoachRef>([
    ["wks-fin-07", { kind: "observable", id: "io_host" }],
    ["203.0.113.44", { kind: "observable", id: "io_ip" }],
    ["blue1-t7", { kind: "ttp", id: "ttp_7" }],
    ...more,
  ]);
  return {
    ids: new Set([CARD, EVENT, EVIDENCE, LOOSE_EVIDENCE]),
    evidenceCards: new Map([[EVIDENCE, "crd_EVIDENCE_CARD"]]),
    named,
    pattern: namedPattern(named.keys()),
    open: vi.fn(),
  };
}

function shown(text: string, l: CoachLinks = links()): CoachLinks {
  render(<CoachText text={text} links={l} />);
  return l;
}

describe("What a coach answer cites or names on the board opens", () => {
  it.each([
    [`[${CARD}]`, "card …HKMBFS", { kind: "card", id: CARD }],
    [`[${EVENT}]`, "event …6CZ7N1", { kind: "event", id: EVENT }],
    [`[${EVIDENCE}]`, "evidence …2V7KH9", { kind: "card", id: "crd_EVIDENCE_CARD" }],
    [`[${LOOSE_EVIDENCE}]`, "evidence …2V7XXX", { kind: "evidence", id: LOOSE_EVIDENCE }],
  ])("a cited %s opens what it is", (cited, label, ref) => {
    const l = shown(`See ${cited}.`);

    fireEvent.click(screen.getByRole("button", { name: label }));

    expect(l.open).toHaveBeenCalledWith(ref);
  });

  it("opens an id written without its brackets", () => {
    const l = shown(`Event ${EVENT} has no evidence.`);

    fireEvent.click(screen.getByRole("button", { name: "event …6CZ7N1" }));

    expect(l.open).toHaveBeenCalledWith({ kind: "event", id: EVENT });
  });

  it("leaves an id that isn't on the board as a tag", () => {
    shown("See [crd_01ZZZZZZZZZZZZZZZZZZZZZZZZ].");

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("card …ZZZZZZ")).toHaveAttribute("title", "crd_01ZZZZZZZZZZZZZZZZZZZZZZZZ");
  });

  it("opens a value it names, in code or in its words, in any case", () => {
    const l = shown("What else ran on `WKS-FIN-07`, and who talked to 203.0.113.44? Check wks-fin-07 too.");

    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["WKS-FIN-07", "203.0.113.44", "wks-fin-07"]);
    buttons.forEach((b) => fireEvent.click(b));
    expect(l.open).toHaveBeenNthCalledWith(1, { kind: "observable", id: "io_host" });
    expect(l.open).toHaveBeenNthCalledWith(2, { kind: "observable", id: "io_ip" });
  });

  it("opens a TTP report by its key", () => {
    const l = shown("BLUE1-T7 still has open items.");

    fireEvent.click(screen.getByRole("button", { name: "BLUE1-T7" }));

    expect(l.open).toHaveBeenCalledWith({ kind: "ttp", id: "ttp_7" });
  });

  it("doesn't open a value inside a longer one", () => {
    shown("Is 203.0.113.440 or 1203.0.113.44 the same? WKS-FIN-077 is another host.");

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("doesn't open a domain inside a longer dotted name", () => {
    const l = links([["evil.com", { kind: "observable", id: "io_domain" }]]);

    shown("It resolved evil.com.attacker.net and 203.0.113.44.example.org.", l);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens a value that ends a sentence", () => {
    const l = links([["evil.com", { kind: "observable", id: "io_domain" }]]);

    shown("Who talked to 203.0.113.44. Then evil.com.", l);

    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["203.0.113.44", "evil.com"]);
  });

  it("opens no value in code shorter than three characters, but an id in code still opens", () => {
    const l = links([["ip", { kind: "observable", id: "io_short" }]]);

    shown(`Check \`ip\` and \`${CARD}\`.`, l);

    expect(screen.getByText("ip").tagName).toBe("CODE");
    fireEvent.click(screen.getByRole("button", { name: CARD }));
    expect(l.open).toHaveBeenCalledWith({ kind: "card", id: CARD });
  });

  it("opens the same value in each piece of text it is named in", () => {
    shown("**On WKS-FIN-07:** check WKS-FIN-07, then *WKS-FIN-07*.");

    expect(screen.getAllByRole("button", { name: "WKS-FIN-07" })).toHaveLength(3);
  });

  it("opens without also picking the card it sits on", () => {
    const pick = vi.fn();
    const l = links();
    render(
      <div onClick={pick}>
        <CoachText text={`See [${CARD}].`} links={l} />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "card …HKMBFS" }));

    expect(l.open).toHaveBeenCalledTimes(1);
    expect(pick).not.toHaveBeenCalled();
  });

  it("opens nothing off the board", () => {
    render(<CoachText text={`See [${CARD}] on WKS-FIN-07.`} />);

    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("namedPattern", () => {
  it("finds the longest name first, and ignores names too short to be links", () => {
    const pattern = namedPattern(["WKS", "WKS-FIN-07", "ip"])!;

    expect([..."on WKS-FIN-07 and ip".matchAll(pattern)].map((m) => m[0])).toEqual(["WKS-FIN-07"]);
  });

  it("is null when there are no names", () => {
    expect(namedPattern([])).toBeNull();
  });
});
