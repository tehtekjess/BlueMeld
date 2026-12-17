import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CardView } from "./CardView";
import cards from "../../test/fixtures/api/investigation-cards.json";
import events from "../../test/fixtures/api/investigation-events.json";
import board from "../../test/fixtures/api/investigation.json";
import type { Card, Evidence, ObservableRef, Suggestion, TimelineEvent } from "../types";
import { evidenceDownloadUrl, evidenceUrl } from "./evidence";

const recorded = cards as unknown as Card[];
const labels = board.labels;

/** The first recorded card of a kind, with any fields changed. */
function cardOf(kind: string, over: Partial<Card> = {}): Card {
  const card = recorded.find((c) => c.kind === kind);
  if (!card) throw new Error(`No ${kind} card in the recording`);
  return { ...card, ...over };
}

const excerpt = cardOf("excerpt");
const evidence = excerpt.evidence!;
const note = cardOf("note");
const eventCard = cardOf("event");
const event = (events as unknown as TimelineEvent[]).find((e) => e.id === eventCard.event_id)!;

describe("CardView", () => {
  it("has no 'during review' badge: boards are never under review (defect 24)", () => {
    const card = { ...(cards.find((c) => c.kind === "note") as unknown as Card), meta: { during_review: true } };
    render(<CardView card={card} labels={board.labels} />);
    expect(screen.getByText(card.author_name!)).toBeInTheDocument();
    expect(screen.queryByText("during review")).not.toBeInTheDocument();
  });

  it("shows a note's author, text and chips", () => {
    render(<CardView card={note} labels={labels} />);

    const article = screen.getByRole("article");
    expect(within(article).getByText(note.author_name!)).toBeInTheDocument();
    expect(article.querySelector(".card-text")).toHaveTextContent(note.body);
    expect(within(article).getAllByRole("button").length).toBeGreaterThan(0); // the chip row
    expect(article.querySelector(".kind-tag")).toBeNull();
  });

  it("names an author it does not know 'Unknown'", () => {
    render(<CardView card={{ ...note, author_name: null }} labels={labels} />);

    expect(screen.getByText("Unknown")).toBeInTheDocument();
  });

  it.each([
    ["intel", labels.intel_cell],
    ["gold", labels.gold],
    ["management", labels.management],
    ["integration", "Integration"],
  ])("badges an author with the %s role in the organization's words", (role, badge) => {
    render(<CardView card={{ ...note, author_role: role }} labels={labels} />);

    expect(screen.getByText(badge)).toHaveClass("badge");
  });

  it("shows a pinned card as pinned", () => {
    render(<CardView card={{ ...note, pinned: true }} labels={labels} />);

    expect(screen.getByLabelText("Pinned")).toBeInTheDocument();
    expect(screen.getByRole("article")).toHaveClass("pinned");
  });

  it("says who is editing a locked card", () => {
    render(<CardView card={{ ...note, locked_by: "usr_2", locked_by_name: "Ana Diaz" }} labels={labels} />);

    expect(screen.getByTitle("Ana Diaz is editing")).toHaveTextContent("Ana Diaz");
    expect(screen.getByRole("article")).toHaveClass("locked");
  });

  it("shows the caller's anchor, presence, actions and footer", () => {
    render(
      <CardView
        card={note}
        labels={labels}
        anchor={<span>BLUE1-T3</span>}
        presence={<span>2 viewing</span>}
        actions={<button>Edit</button>}
        footer={<button>Reply</button>}
        selected
      />,
    );

    expect(screen.getByText("BLUE1-T3")).toBeInTheDocument();
    expect(screen.getByText("2 viewing")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
    expect(screen.getByRole("article")).toHaveClass("selected");
  });

  it("lets a draggable card be dragged", () => {
    const onDragStart = vi.fn();
    render(<CardView card={note} labels={labels} draggable onDragStart={onDragStart} />);

    fireEvent.dragStart(screen.getByRole("article"));

    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("article")).toHaveAttribute("draggable", "true");
  });

  it("quotes a short card it replies to in full", () => {
    render(<CardView card={note} labels={labels} replyTo={{ ...note, body: "Seen on FS-01 too." }} />);

    expect(screen.getByText(`↪ ${note.author_name}: Seen on FS-01 too.`)).toBeInTheDocument();
  });

  it.each([
    [120, false],
    [121, true],
  ])("quotes a reply to %i characters with an ellipsis: %s", (length, cut) => {
    const body = "x".repeat(length);

    render(<CardView card={note} labels={labels} replyTo={{ ...note, body }} />);

    const quote = document.querySelector(".bcard-reply")!;
    expect(quote.textContent.endsWith("…")).toBe(cut);
    expect(quote.textContent).toContain("x".repeat(120));
    expect(quote.textContent).not.toContain("x".repeat(121));
  });

  it("shows the editor instead of the body while editing, without chips", () => {
    render(<CardView card={note} labels={labels} editing={<textarea aria-label="Card text" />} />);

    expect(screen.getByRole("textbox", { name: "Card text" })).toBeInTheDocument();
    expect(document.querySelector(".card-text")).toBeNull();
    expect(document.querySelector(".chip-row")).toBeNull();
  });
});

describe("evidence on a card", () => {
  it("keeps an excerpt's layout and names its evidence", () => {
    render(<CardView card={excerpt} labels={labels} />);

    expect(document.querySelector("pre.card-pre")).toHaveTextContent(excerpt.body.slice(0, 20));
    const line = document.querySelector(".bcard-evidence")!;
    expect(line).toHaveTextContent(evidence.id.slice(-8));
    expect(line).toHaveTextContent(`sha256:${evidence.sha256.slice(0, 10)}…`);
    expect(within(line as HTMLElement).getByTitle(`SHA-256 ${evidence.sha256}`)).toBeInTheDocument();
  });

  it.each([
    [true, true],
    [false, false],
  ])("marks evidence Management can see (%s)", (visible, badge) => {
    render(<CardView card={{ ...excerpt, evidence: { ...evidence, management_visible: visible } }} labels={labels} />);

    expect(screen.queryByText("management-visible") !== null).toBe(badge);
  });

  it("shows a screenshot that opens full size", () => {
    const image: Evidence = { ...evidence, kind: "image", caption: "Phishing email", mime: "image/png" };

    render(<CardView card={{ ...excerpt, kind: "image", body: "", evidence: image }} labels={labels} />);

    const img = screen.getByRole("img", { name: "Phishing email" });
    expect(img).toHaveAttribute("src", evidenceUrl(image.id));
    expect(img.closest("a")).toHaveAttribute("href", evidenceUrl(image.id));
  });

  it.each([
    ["its caption", { caption: "Phishing email", filename: "mail.png" }, "Phishing email"],
    ["its file name", { caption: "", filename: "mail.png" }, "mail.png"],
    ["'screenshot'", { caption: "", filename: null }, "screenshot"],
  ])("describes a screenshot by %s", (_case, over, alt) => {
    const image = { ...evidence, ...over, kind: "image" } as Evidence;

    render(<CardView card={{ ...excerpt, kind: "image", body: "", evidence: image }} labels={labels} />);

    expect(screen.getByRole("img", { name: alt })).toBeInTheDocument();
  });

  it("offers a file to download with its size", () => {
    const file: Evidence = { ...evidence, kind: "file", filename: "beacon.pcap", size: 2048, mime: "application/pcap" };

    render(<CardView card={{ ...excerpt, kind: "file", body: "", evidence: file }} labels={labels} />);

    const link = screen.getByRole("link", { name: /beacon\.pcap/ });
    expect(link).toHaveAttribute("href", evidenceDownloadUrl(file.id));
    expect(link).toHaveTextContent("2.0 KB");
  });

  it.each([
    ["a text file", "text/plain", true],
    ["a binary file", "application/pdf", false],
  ])("keeps the layout of %s's text: %s", (_case, mime, mono) => {
    const file: Evidence = { ...evidence, kind: "file", mime };

    render(<CardView card={{ ...excerpt, kind: "file", evidence: file }} labels={labels} />);

    expect(document.querySelector("pre.card-pre") !== null).toBe(mono);
  });

  it("replaces tombstoned evidence with the reason and the hash that remains", () => {
    const gone: Evidence = { ...evidence, tombstoned: true, tombstone_reason: "Contained personal data" };

    render(<CardView card={{ ...excerpt, evidence: gone }} labels={labels} />);

    const callout = document.querySelector(".callout")!;
    expect(callout).toHaveTextContent("Evidence tombstoned: Contained personal data.");
    expect(callout).toHaveTextContent(`Hash ${evidence.sha256.slice(0, 16)}… and the audit trail remain.`);
    expect(document.querySelector(".bcard-evidence")).toBeNull();
  });

  it("says a card's evidence was tombstoned even without a reason", () => {
    render(<CardView card={{ ...excerpt, meta: { tombstoned: true } }} labels={labels} />);

    expect(document.querySelector(".callout")).toHaveTextContent(/^Evidence tombstoned\. Hash/);
  });
});

describe("kinds of card", () => {
  it("shows an event card's event instead of its text", () => {
    render(<CardView card={eventCard} labels={labels} event={event} />);

    expect(document.querySelector(".event-sum")).toBeInTheDocument();
    expect(document.querySelector(".card-text")).toBeNull();
  });

  it("shows an event card's text until its event loads", () => {
    render(<CardView card={eventCard} labels={labels} event={null} />);

    expect(document.querySelector(".card-text")).toHaveTextContent(eventCard.body);
  });

  it.each([
    ["an excerpt", "excerpt", {}, "excerpt"],
    ["a screenshot", "image", {}, "screenshot"],
    ["a file", "file", {}, "file"],
    ["an event", "event", {}, "event"],
    ["a hypothesis", "hypothesis", {}, "hypothesis"],
    ["a reply from Gold", "gold", {}, "reply"],
    ["a query on a platform", "query", { meta: { platform: "Splunk" } }, "query · Splunk"],
    ["a query", "query", { meta: {} }, "query"],
    [
      "a check on a platform",
      "check",
      { meta: { platform: "CrowdStrike", outcome: "nothing_found" } },
      "check · CrowdStrike",
    ],
    ["a Management comment", "management", { meta: {} }, "comment"],
    ["a coach rewrite", "coach", { meta: { type: "rewrite" } }, "rewrite draft"],
    ["an offline coach question", "coach", { meta: { offline: true } }, "question bank"],
    ["a coach prompt", "coach", { meta: { mode: "socratic" } }, "socratic mode"],
    ["an Intel note on a report", "intel", { ttp_report_id: "ttp_1" }, "on report"],
  ] as const)("tags %s", (_case, kind, over, tag) => {
    render(<CardView card={{ ...note, ...over, kind }} labels={labels} />);

    expect(document.querySelector(".kind-tag")).toHaveTextContent(tag);
  });

  it("gives an Intel note that isn't on a report no tag", () => {
    render(<CardView card={{ ...note, kind: "intel", author_role: "intel", ttp_report_id: null }} labels={labels} />);

    expect(document.querySelector(".kind-tag")).toBeNull();
  });

  const coach: Card = {
    ...note,
    kind: "coach",
    author_role: "coach",
    author_name: "Coach",
    meta: { mode: "training" },
  };

  it("shows the coach's card with its own avatar, its name once, and no chips", () => {
    render(<CardView card={coach} labels={labels} />);

    expect(screen.getAllByText("Coach")).toHaveLength(1);
    expect(screen.getByText("Coach")).toHaveClass("bcard-author");
    expect(screen.getByText(/training mode/)).toBeInTheDocument();
    expect(document.querySelector(".avatar")).toHaveStyle({ background: "var(--k-coach)" });
    expect(document.querySelector(".chip-row")).toBeNull();
  });

  it("formats the coach's answer: its list as a list, its bold as bold", () => {
    const body = "- **Scope:** which other hosts did it reach?\n- When did it start?";
    render(<CardView card={{ ...coach, body }} labels={labels} />);

    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(["Scope: which other hosts did it reach?", "When did it start?"]);
    expect(screen.getByText("Scope:").tagName).toBe("STRONG");
    expect(document.body.textContent).not.toContain("**");
  });

  it("folds away why the question bank asked each question, when the card carries the reasons", () => {
    const reasons = ["the question asks about persistence", "the board's next step is building the timeline"];
    render(
      <CardView
        card={{
          ...coach,
          body: "- Would this survive a reboot?\n- What happened first?",
          meta: { offline: true, reasons },
        }}
        labels={labels}
      />,
    );

    const why = screen.getByText("Why these questions").closest("details")!;
    expect(why).not.toHaveAttribute("open");
    expect(
      within(why)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["The question asks about persistence.", "The board's next step is building the timeline."]);
  });

  it("shows no reasons when the card carries none", () => {
    render(
      <CardView card={{ ...coach, body: "- What next?", meta: { offline: true, reasons: null } }} labels={labels} />,
    );

    expect(screen.queryByText("Why these questions")).toBeNull();
  });

  it.each([
    ["hour", "The model allowance for this hour is used, so these questions come from the question bank."],
    ["day", "The model allowance for today is used, so these questions come from the question bank."],
  ])("says when the asker's %s allowance was used, so the question bank answered", (allowance, note) => {
    render(
      <CardView card={{ ...coach, body: "- What changed?", meta: { offline: true, allowance } }} labels={labels} />,
    );

    expect(screen.getByText(note)).toBeInTheDocument();
    expect(screen.getByText(/question bank$/)).toHaveClass("kind-tag");
  });
});

describe("checks and searches", () => {
  const [found, blocked] = recorded.filter((c) => c.kind === "check");

  it("shows a check quietly, with what came of it as a badge, where it looked, and its query", () => {
    render(<CardView card={found!} labels={labels} />);

    const article = screen.getByRole("article");
    expect(article).toHaveClass("bcard-check");
    expect(article.querySelector(".card-text")).toHaveTextContent(found!.body);
    expect(within(article).getByText("Nothing found")).toHaveClass("badge");
    expect(within(article).getByText("proxy logs · 2026-09-14 13:58Z to 2026-09-21 16:58Z")).toBeInTheDocument();
    expect(article.querySelector("pre")).toHaveTextContent(String(found!.meta.query));
    expect(article.querySelector(".bcard-evidence")).toBeNull();
  });

  it("shows why a check couldn't be run, in a warning badge, with the words given", () => {
    render(<CardView card={blocked!} labels={labels} />);

    const article = screen.getByRole("article");
    expect(within(article).getByText("Couldn't check: no telemetry")).toHaveClass("badge-warn");
    expect(within(article).getByText("The payroll servers have no Falcon sensor yet")).toBeInTheDocument();
    expect(article.querySelector("pre")).toBeNull(); // it ran no query
  });

  it("shows only the words of a check that couldn't be run for another reason", () => {
    const meta = { ...blocked!.meta, reason: "other", reason_text: "The index rolled over" };
    render(<CardView card={{ ...blocked!, meta }} labels={labels} />);

    expect(screen.getByText("Couldn't check")).toHaveClass("badge-warn");
    expect(screen.getByText("The index rolled over")).toBeInTheDocument();
  });

  it("shows when a query searched, and opens the search in a new tab", () => {
    const link = "https://splunk.example/en-US/app/search/search?sid=1";
    const meta = { platform: "Splunk", span_from: "2026-10-01T09:00:00Z", span_to: "2026-10-01T11:30:00Z", link };
    render(<CardView card={{ ...note, kind: "query", meta }} labels={labels} />);

    expect(screen.getByText(/Searched 2026-10-01 09:00Z to 2026-10-01 11:30Z/)).toBeInTheDocument();
    const open = screen.getByRole("link", { name: /Open the search/ });
    expect(open).toHaveAttribute("href", link);
    expect(open).toHaveAttribute("target", "_blank");
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each([
    ["a query from before searches had details", { platform: "Splunk" }],
    ["a link the board won't open", { link: "javascript:alert(1)" }],
  ])("shows no search line for %s", (_case, meta) => {
    render(<CardView card={{ ...note, kind: "query", meta }} labels={labels} />);

    expect(document.querySelector(".search-line")).toBeNull();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("Management suggestions", () => {
  const suggestion: Suggestion = {
    type: "tie_observable",
    observable_id: "obs_1",
    value: "7z.exe",
    observable_type: "file",
    field_key: "tool",
    ttp_report_id: "ttp_1",
    status: "open",
  };
  const comment = (s: Suggestion) => ({
    ...note,
    kind: "management" as const,
    author_role: "management",
    meta: { suggestion: s },
  });

  it("tags the card as a suggestion and shows what to tie, and where", () => {
    render(<CardView card={comment(suggestion)} labels={labels} />);

    expect(document.querySelector(".kind-tag")).toHaveTextContent("suggestion");
    expect(document.querySelector(".suggestion")).toHaveTextContent(/^Tie 7z\.exe \(.+\) as tool/);
  });

  it("ties a value with no field as supporting", () => {
    render(<CardView card={comment({ ...suggestion, field_key: "" })} labels={labels} />);

    expect(document.querySelector(".suggestion")).toHaveTextContent(/as supporting/);
  });

  it("unties a value without naming a field", () => {
    render(<CardView card={comment({ ...suggestion, type: "untie_observable" })} labels={labels} />);

    expect(document.querySelector(".suggestion")).toHaveTextContent(/^Untie 7z\.exe/);
    expect(document.querySelector(".suggestion")).not.toHaveTextContent(/ as /);
  });

  it.each([
    ["open", "badge-warn"],
    ["applied", "badge-ok"],
    ["declined", "badge-outline"],
  ] as const)("shows an %s suggestion's state", (status, cls) => {
    render(<CardView card={comment({ ...suggestion, status })} labels={labels} />);

    expect(within(document.querySelector<HTMLElement>(".suggestion")!).getByText(status)).toHaveClass(cls);
  });

  it("shows the note given with a decision", () => {
    render(<CardView card={comment({ ...suggestion, status: "declined", note: "Not the tool" })} labels={labels} />);

    expect(screen.getByText("“Not the tool”")).toBeInTheDocument();
  });
});

describe("system cards", () => {
  const system = cardOf("system");

  it("shows a system card as a one-line notice with the caller's actions", () => {
    render(<CardView card={system} labels={labels} actions={<button>Open</button>} />);

    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(document.querySelector(".sysline")).toHaveClass("sys-action");
    expect(document.querySelector(".sys-text")).toHaveTextContent(system.body.split("\n\n")[0]!);
    expect(screen.getByRole("button", { name: "Open" })).toBeInTheDocument();
  });

  it("puts the paragraphs after the first under the notice", () => {
    const body = "Returned by the Intel cell.\n\nAdd the archive's path.\n\nName the tool.";

    render(<CardView card={{ ...system, body, meta: { type: "returned" } }} labels={labels} />);

    expect(document.querySelector(".sys-text")).toHaveTextContent("Returned by the Intel cell.");
    expect(document.querySelector(".sys-more")!.textContent).toBe("Add the archive's path.\n\nName the tool.");
    expect(document.querySelector(".sysline")).toHaveClass("sys-returned");
  });

  it("lists the questions a returned report asks", () => {
    render(
      <CardView
        card={{ ...system, meta: { type: "returned", questions: ["Which host?", "Which account?"] } }}
        labels={labels}
      />,
    );

    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Which host?", "Which account?"]);
  });

  it.each([
    ["merge", "sys-merge"],
    ["deconfliction", "sys-deconf"],
    ["status", ""],
  ])("styles a %s notice", (type, cls) => {
    render(<CardView card={{ ...system, meta: { type } }} labels={labels} />);

    expect(document.querySelector(".sysline")!.className.trim()).toBe(`sysline ${cls}`.trim());
  });

  it("shows a notice without a type plainly", () => {
    render(<CardView card={{ ...system, meta: {} }} labels={labels} />);

    expect(document.querySelector(".sysline")!.className.trim()).toBe("sysline");
    expect(document.querySelector(".sys-dot")).toBeInTheDocument();
  });
});

describe("an event card's values", () => {
  const inText = eventCard.chips[0]!;
  const named: ObservableRef = {
    observable_id: "obs_hash",
    type: "hash",
    subtype: "sha256",
    value: "a77ed3139149a9357b57fe20f9533789f82571d7b18eb87df52c231703025207",
    ioc: "yes",
  };
  const both: TimelineEvent = {
    ...event,
    observables: [{ ...named, ...inText, observable_id: inText.observable_id!, ioc: "no" }, named],
  };
  const value = (text: string) => screen.getByText(text, { selector: "button *" }).closest("button")!;

  it("lists each once: those in its text, then the others its event names (regression: two lists)", () => {
    render(<CardView card={eventCard} labels={labels} event={both} />);

    const row = document.querySelectorAll(".chip-row button .ellipsis");
    expect([...row].map((x) => x.textContent)).toEqual([...new Set(eventCard.chips.map((c) => c.value)), named.value]);
    expect(document.querySelector(".obs-pill")).toBeNull();
    expect(value(named.value)).toHaveClass("confirmed", "ioc");
  });

  it("shows one that was taken off the board as untagged, to be tagged again", () => {
    const onChip = vi.fn();
    render(<CardView card={eventCard} labels={labels} event={both} onBoard={new Set()} onChip={onChip} />);

    expect(value(named.value)).not.toHaveClass("confirmed");
    fireEvent.click(value(named.value));

    expect(onChip).toHaveBeenCalledWith(
      expect.objectContaining({ value: named.value, confirmed: false, observable_id: null, ioc: null }),
      value(named.value),
    );
  });

  it("shows them for an event whose text holds none", () => {
    render(<CardView card={{ ...eventCard, chips: [] }} labels={labels} event={{ ...both, observables: [named] }} />);

    expect(value(named.value)).toBeInTheDocument();
  });
});
