import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card, CardKind } from "@shared/types";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import { caretRect, fromField, fromWindowSelection, parseTimestamp, textBefore, trimSpan } from "./selection";

describe("trimSpan", () => {
  const span = (text: string): string => {
    const [s, e] = trimSpan(text, 0, text.length);
    return text.slice(s, e);
  };

  it("drops whitespace, quotes and trailing commas around a value", () => {
    expect(span('  "10.4.2.13", ')).toBe("10.4.2.13");
    expect(span("`cmd.exe`;")).toBe("cmd.exe");
    expect(span("'evil.example'")).toBe("evil.example");
  });

  it("drops one wrapping bracket pair, but not around a single character", () => {
    expect(span("<a@b.c>")).toBe("a@b.c");
    expect(span("(x)")).toBe("x");
    expect(span("[[x]]")).toBe("[x]");
    expect(span("()")).toBe("()");
    expect(span("(x]")).toBe("(x]");
  });

  it("keeps to the span it is given", () => {
    expect(trimSpan("ab  cd  ef", 2, 8)).toEqual([4, 6]);
    expect(trimSpan("   ", 0, 3)).toEqual([3, 3]);
  });
});

describe("textBefore", () => {
  it("is the text before a position, at most 40 characters of it", () => {
    expect(textBefore("src_ip=10.0.0.1", 7)).toBe("src_ip=");
    expect(textBefore("x".repeat(50) + "y", 50)).toBe("x".repeat(40));
  });
});

describe("parseTimestamp", () => {
  it("reads epoch seconds and milliseconds", () => {
    expect(parseTimestamp("1700000000")).toBe("2023-11-14T22:13:20.000Z");
    expect(parseTimestamp("1700000000123")).toBe("2023-11-14T22:13:20.123Z");
  });

  it("reads ISO times in UTC unless they carry an offset", () => {
    expect(parseTimestamp("2026-03-14 08:14")).toBe("2026-03-14T08:14:00.000Z");
    expect(parseTimestamp("[2026-03-14T08:14:05.250Z]")).toBe("2026-03-14T08:14:05.250Z");
    expect(parseTimestamp("2026-03-14T08:14:05z")).toBe("2026-03-14T08:14:05.000Z");
    expect(parseTimestamp("2026-03-14T08:14:05+0200")).toBe("2026-03-14T06:14:05.000Z");
    expect(parseTimestamp("2026-03-14T08:14:05 -05:30")).toBe("2026-03-14T13:44:05.000Z");
    expect(parseTimestamp("2026-13-14T08:14:05")).toBeNull();
  });

  it("reads syslog times in the current year", () => {
    const year = new Date().getUTCFullYear();
    expect(parseTimestamp("Mar  4 08:14:05")).toBe(`${year}-03-04T08:14:05.000Z`);
    expect(parseTimestamp("Foo 4 08:14:05")).toBeNull();
  });

  it("reads a date alone as midnight UTC, and anything Date can parse", () => {
    expect(parseTimestamp("2026-03-14")).toBe("2026-03-14T00:00:00.000Z");
    expect(parseTimestamp("March 14, 2026 08:14:05 GMT")).toBe("2026-03-14T08:14:05.000Z");
    expect(parseTimestamp("not a time")).toBeNull();
  });
});

const RANGE_RECT = new DOMRect(10, 20, 30, 16);
const allCards = cards as unknown as Card[];

/** A card's text in the page, the way the stream renders it, inside `root`. */
function renderCardText(root: HTMLElement, c: Card, text = c.body): Text {
  const cardEl = document.createElement("div");
  cardEl.dataset.cardId = c.id;
  const body = document.createElement("div");
  body.className = "card-pre";
  body.textContent = text;
  cardEl.appendChild(body);
  root.appendChild(cardEl);
  return body.firstChild as Text;
}

/** Select `node`'s characters from `start` to `end`. */
function select(node: Node, start: number, end: number): void {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const s = window.getSelection()!;
  s.removeAllRanges();
  s.addRange(range);
}

/** A recorded excerpt card with another body (and kind). */
function excerpt(body: string, kind: CardKind = "excerpt"): Card {
  const base = allCards.find((c) => c.kind === "excerpt")!;
  return { ...base, id: `${base.id}_t`, kind, body };
}

describe("fromWindowSelection", () => {
  let root: HTMLElement;
  beforeEach(() => {
    // jsdom has no layout: a selection measures as a fixed box
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => RANGE_RECT,
    });
    root = document.body.appendChild(document.createElement("div"));
  });
  afterEach(() => {
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
    window.getSelection()?.removeAllRanges();
    root.remove();
  });

  it("is a span of the card's body when the selection lies in a card's text", () => {
    const c = allCards.find((x) => x.chips.some((ch) => !ch.confirmed))!;
    const ip = c.chips.find((ch) => !ch.confirmed)!;
    select(renderCardText(root, c), ip.start, ip.end + 1); // with the space after it

    expect(fromWindowSelection(new Map([[c.id, c]]))).toEqual({
      text: ip.value,
      rect: { left: 10, right: 40, top: 20, bottom: 36 },
      cardId: c.id,
      start: ip.start,
      end: ip.end,
      before: textBefore(c.body, ip.start),
      header: undefined,
    });
  });

  it.each([
    ["CSV", "src_ip,dst_ip,bytes\n10.4.2.17,203.0.113.44,4096", "203.0.113.44", "dst_ip"],
    ["TSV", "host\tuser\nWKS-FIN-07\tj.moreno", "j.moreno", "user"],
    ["pipes", "time | host\n08:14 | FS-01", "FS-01", "host"],
    ["a first-line selection", "src_ip,dst_ip\n10.4.2.17,203.0.113.44", "dst_ip", undefined],
    ["a header that is a log line", "2026-09-21T14:31:07Z,proxy\n10.4.2.17,GET", "GET", undefined],
    ["no delimiter", "proxy log\n10.4.2.17 GET", "GET", undefined],
    ["a long column name", `${"x".repeat(40)},b\n10.4.2.17,GET`, "10.4.2.17", undefined],
  ])("reads the column name above the selection in a pasted table: %s", (_what, body, value, header) => {
    const c = excerpt(body);
    const start = body.lastIndexOf(value);
    select(renderCardText(root, c), start, start + value.length);

    expect(fromWindowSelection(new Map([[c.id, c]]))?.header).toBe(header);
  });

  it("reads no column names in a note", () => {
    const c = excerpt("src_ip,dst_ip\n10.4.2.17,203.0.113.44", "note");
    select(renderCardText(root, c), 24, 36);

    expect(fromWindowSelection(new Map([[c.id, c]]))).toMatchObject({ text: "203.0.113.44", header: undefined });
  });

  it("is the plain text when the card isn't known or its text has changed", () => {
    const c = excerpt("beacon to 203.0.113.44");
    select(renderCardText(root, c, "beacon to 203.0.113.44 (edited)"), 10, 22);
    const plain = { text: "203.0.113.44", rect: { left: 10, right: 40, top: 20, bottom: 36 } };

    expect(fromWindowSelection(new Map())).toEqual(plain);
    expect(fromWindowSelection(new Map([[c.id, { ...c, body: "other text entirely" }]]))).toEqual(plain);
  });

  it("is null without a selection, for a collapsed or blank one, and outside `within`", () => {
    const node = renderCardText(root, excerpt("   203.0.113.44"));
    const elsewhere = document.body.appendChild(document.createElement("div"));

    expect(fromWindowSelection(new Map())).toBeNull();
    select(node, 1, 1);
    expect(fromWindowSelection(new Map())).toBeNull();
    select(node, 0, 3);
    expect(fromWindowSelection(new Map())).toBeNull();
    select(node, 3, 15);
    expect(fromWindowSelection(new Map(), elsewhere)).toBeNull();
    expect(fromWindowSelection(new Map(), root)).toMatchObject({ text: "203.0.113.44" });
    elsewhere.remove();
  });

  it("is null when the selection is only quotes", () => {
    const c = excerpt(`a "" b`);
    select(renderCardText(root, c), 2, 4);

    expect(fromWindowSelection(new Map([[c.id, c]]))).toBeNull();
    expect(fromWindowSelection(new Map())).toBeNull();
  });

  it.each([
    [2000, true],
    [2001, false],
  ])("takes a selection of %i characters: %s", (n, taken) => {
    select(renderCardText(root, excerpt("x".repeat(n))), 0, n);

    expect(fromWindowSelection(new Map()) !== null).toBe(taken);
  });

  it("is null inside a text field", () => {
    const ta = root.appendChild(document.createElement("textarea"));
    ta.textContent = "203.0.113.44";
    select(ta.firstChild!, 0, 12);

    expect(fromWindowSelection(new Map())).toBeNull();
  });
});

describe("fromField", () => {
  let ta: HTMLTextAreaElement;
  beforeEach(() => {
    ta = document.body.appendChild(document.createElement("textarea"));
    ta.value = 'beacon to "203.0.113.44", then FS-01';
  });
  afterEach(() => ta.remove());

  it("is the field's selection, trimmed, with the text before it and a way back", () => {
    ta.setSelectionRange(10, 25);

    expect(fromField(ta)).toMatchObject({
      text: "203.0.113.44",
      before: 'beacon to "',
      restore: { el: ta, start: 10, end: 25 },
    });
  });

  it.each([
    ["inside a word", 33, "FS-01"],
    ["at a word's end", 36, "FS-01"],
    ["at a word's start", 31, "FS-01"],
    ["at the field's start", 0, "beacon"],
  ])("is the word at the caret %s", (_where, at, word) => {
    ta.setSelectionRange(at, at);

    expect(fromField(ta)?.text).toBe(word);
  });

  it("is null with the caret between spaces", () => {
    ta.value = "a   b";
    ta.setSelectionRange(2, 2);

    expect(fromField(ta)).toBeNull();
  });
});

describe("caretRect", () => {
  let ta: HTMLTextAreaElement;
  beforeEach(() => {
    ta = document.body.appendChild(document.createElement("textarea"));
    ta.value = "first line\nsecond line";
    vi.spyOn(ta, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 200, 300, 60));
  });
  afterEach(() => ta.remove());

  it("keeps the caret inside the field, one line high", () => {
    expect(caretRect(ta, 3)).toEqual({ left: 100, right: 100, top: 200, bottom: 218 });
  });

  it("uses the field's own line height", () => {
    ta.style.lineHeight = "24px";

    expect(caretRect(ta, 10)).toEqual({ left: 100, right: 100, top: 200, bottom: 224 });
  });

  it("clamps a caret measured beyond the field to its last line and right edge", () => {
    vi.spyOn(HTMLSpanElement.prototype, "getClientRects").mockReturnValue([
      new DOMRect(1000, 1000, 8, 18),
    ] as unknown as DOMRectList);

    expect(caretRect(ta, ta.value.length)).toEqual({ left: 396, right: 396, top: 242, bottom: 260 });
  });

  it("measures an input on one line, and leaves no mirror behind", () => {
    const input = document.body.appendChild(document.createElement("input"));
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 30));
    const before = document.body.childElementCount;

    expect(caretRect(input, 0)).toEqual({ left: 0, right: 0, top: 0, bottom: 18 });
    expect(document.body.childElementCount).toBe(before);
    input.remove();
  });
});
