import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CoachText, coachBlocks } from "./CoachText";

function shown(text: string): HTMLElement {
  render(<CoachText text={text} />);
  return document.querySelector(".coach-text")!;
}

describe("CoachText: the coach's Markdown, formatted", () => {
  it("shows a list of questions as a list, with each item's bold lead-in bold", () => {
    const box = shown("- **Provenance:** where did `upd.exe` come from?\n- *When* did it first run?");

    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "Provenance: where did upd.exe come from?",
      "When did it first run?",
    ]);
    expect(screen.getByText("Provenance:").tagName).toBe("STRONG");
    expect(screen.getByText("upd.exe").tagName).toBe("CODE");
    expect(screen.getByText("When").tagName).toBe("EM");
    expect(box.textContent).not.toMatch(/[*`]/);
  });

  it("keeps a numbered list's numbers, blank lines between its items included", () => {
    shown("3. Which account?\n\n4. Which host?");

    const list = screen.getByRole("list");
    expect(list.tagName).toBe("OL");
    expect(list).toHaveAttribute("start", "3");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("joins an item's indented next line to it", () => {
    shown("- Which host did it reach\n  first, and when?\n- Then what?");

    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Which host did it reach first, and when?",
      "Then what?",
    ]);
  });

  it("splits paragraphs at blank lines and keeps a paragraph's lines", () => {
    shown("Rubric check (question bank):\n- The timeline has no times.\n\nRead it once more.");

    expect(coachBlocks("One\ntwo\n\nThree").map((b) => b.kind)).toEqual(["p", "p"]);
    expect(screen.getByText(/Rubric check/).tagName).toBe("P");
    expect(screen.getByRole("listitem")).toHaveTextContent("The timeline has no times.");
    expect(screen.getByText("Read it once more.").tagName).toBe("P");
  });

  it("shows a heading as a bold line, drops a rule, and keeps a fenced block's layout", () => {
    shown("## Next steps\n---\nDRAFT (Splunk):\n```\nindex=edr host=WKS-OPS-11\n| stats count\n```");

    expect(screen.getByText("Next steps")).toHaveClass("coach-heading");
    expect(screen.queryByText("---")).toBeNull();
    const pre = document.querySelector("pre") as HTMLElement;
    expect(pre.textContent).toBe("index=edr host=WKS-OPS-11\n| stats count");
  });

  it("never makes a link or loads an image: both show as their words and address", () => {
    const box = shown("See [the guide](https://evil.test/x?d=secret) and ![chart](https://evil.test/pixel.png).");

    expect(box.querySelector("a, img")).toBeNull();
    expect(box.textContent).toBe(
      "See the guide (https://evil.test/x?d=secret) and chart (https://evil.test/pixel.png).",
    );
  });

  it("shortens a cited card, evidence item or event to what it is and the end of its id", () => {
    shown("Shown by [crd_01M78R705VZ6G7T92P8WHKMBFS], [ev_01M78R6ZVVGAFNHSVNGD2V7KH9] and [evt_01ABCDEFGH].");

    const cited = [...document.querySelectorAll(".coach-ref")];
    expect(cited.map((c) => c.textContent)).toEqual(["card …HKMBFS", "evidence …2V7KH9", "event …CDEFGH"]);
    expect(cited[0]).toHaveAttribute("title", "crd_01M78R705VZ6G7T92P8WHKMBFS");
  });

  it("shortens an item of a team's plan it cites, in brackets or whole, to what it is and the end of its id", () => {
    const box = shown("See [phy_01M9KDE4ABCDEFGHJKMNPQRSTV], pqn_01M9KDE4ABCDEFGHJKMNPQRSTW and [req_01M9KD].");

    expect(box.textContent).toBe("See hypothesis …PQRSTV, question …PQRSTW and requirement …01M9KD.");
    const cited = [...document.querySelectorAll(".coach-ref")];
    expect(cited.map((c) => c.textContent)).toEqual(["hypothesis …PQRSTV", "question …PQRSTW", "requirement …01M9KD"]);
    expect(cited[1]).toHaveAttribute("title", "pqn_01M9KDE4ABCDEFGHJKMNPQRSTW");
  });

  it("shows markup in an answer as text", () => {
    const box = shown('<img src=x onerror="alert(1)"> <b>bold?</b>');

    expect(box.querySelector("img, b")).toBeNull();
    expect(box.textContent).toBe('<img src=x onerror="alert(1)"> <b>bold?</b>');
  });

  it("leaves a word's underscores and a lone star as they are", () => {
    const box = shown("Check user_name and 2 * 3 on host_a.");

    expect(box.querySelector("em, strong")).toBeNull();
    expect(box.textContent).toBe("Check user_name and 2 * 3 on host_a.");
  });

  it("shows an unclosed fence's code to the end", () => {
    shown("```\nhost=WKS");

    expect(document.querySelector("pre")).toHaveTextContent("host=WKS");
  });

  it("drops a heading's closing #s but keeps a word's own #", () => {
    const blocks = coachBlocks("## Next steps ##\n# Why C#\n### ###");

    expect(blocks).toEqual([
      { kind: "heading", text: "Next steps" },
      { kind: "heading", text: "Why C#" },
      { kind: "heading", text: "" },
    ]);
  });

  it("shows a link's title as part of its address, and a link after formatting that holds another", () => {
    const box = shown(
      '**See [the guide](https://a.test/g) first** and [notes](https://a.test/n "Notes"), _then_ *ask*.',
    );

    expect(box.querySelector("strong")).toHaveTextContent("See the guide (https://a.test/g) first");
    expect(box.textContent).toBe("See the guide (https://a.test/g) first and notes (https://a.test/n), then ask.");
    expect([...box.querySelectorAll("em")].map((e) => e.textContent)).toEqual(["then", "ask"]);
  });

  it("finds each kind of formatting again after one that covered its first match", () => {
    const box = shown("**a `b` c** `d` __e *f* g__ *h*");

    expect([...box.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["b", "d"]);
    expect([...box.querySelectorAll("strong")].map((s) => s.textContent)).toEqual(["a b c", "e f g"]);
    expect([...box.querySelectorAll("em")].map((e) => e.textContent)).toEqual(["f", "h"]);
  });

  it("reads a link's words up to the nearest [", () => {
    const box = shown("Odd [a [b](https://a.test/b) here.");

    expect(box.textContent).toBe("Odd [a b (https://a.test/b) here.");
  });

  it("keeps a list item whose text is empty", () => {
    expect(coachBlocks("- \n- two\n1. \n2. three")).toEqual([
      { kind: "ul", items: ["", "two"] },
      { kind: "ol", items: ["", "three"], start: 1 },
    ]);
  });
});

/** An answer's length in the tests of hostile answers, and how long its render may take: each of these once took
 * seconds, freezing the board. */
const HOSTILE_CHARS = 5000;
const QUICK_MS = 200;

describe("CoachText: a hostile answer renders quickly", () => {
  const filler = (unit: string, chars = HOSTILE_CHARS): string => unit.repeat(Math.ceil(chars / unit.length));

  it.each([
    ["a heading with a long run of spaces", `# a${" ".repeat(HOSTILE_CHARS)}b`],
    ["bold, then an unclosed link", `${"**a** ".repeat(300)}[a](${"x".repeat(4000)}`],
    ["bold, then an unclosed link with spaces", `${"**a** ".repeat(300)}[a](${filler("x ", 4000)}`],
    ["many unclosed links", filler("[a](")],
    ["many unclosed images", filler("![a](x ")],
    ["many open brackets", filler("[")],
    ["many stars", filler("*a")],
    ["many underscores", filler("_a ")],
    ["many backticks", filler("`")],
    ["a heading cut by a line separator", `#${" ".repeat(HOSTILE_CHARS)}\u2028b`],
    ["a list item cut by a line separator", `- a${" ".repeat(HOSTILE_CHARS)}\u2028b`],
    ["a rule that isn't one", `${filler("- ")}x`],
    ["a list item carried on over many lines", `- a\n${filler("  b c\n")}`],
  ])("%s", (_, text) => {
    const start = performance.now();

    const box = shown(text);

    expect(performance.now() - start).toBeLessThan(QUICK_MS);
    expect(box).not.toBeEmptyDOMElement();
  });
});
