import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Keyframes, Step } from "../types";
import versionReplay from "../../test/fixtures/api/intel-version-replay.json";
import { ReplayCard, type ReplayCardProps } from "./ReplayCard";
import { workspaceKeyframes } from "./replayTestKit";

const workspace = workspaceKeyframes();
const version = structuredClone(versionReplay) as unknown as Keyframes;
/** A step on a team's board (with its board and evidence), and one from an accepted report (technique,
 * report, actor and the account used). */
const boardStep = (): Step => structuredClone(workspace.steps[0]!);
const reportStep = (): Step => structuredClone(version.steps[0]!);
const withCard = (s: Step, card: Partial<Step["card"]>): Step => ({ ...s, card: { ...s.card, ...card } });

function show(step: Step | null, props: Partial<ReplayCardProps> = {}) {
  return render(<ReplayCard step={step} total={workspace.steps.length} nodes={workspace.nodes} {...props} />);
}

/** The value beside a term in the card's details ("When" → "2026-09-21 13:58:40Z"). */
const detail = (term: string) => screen.getByText(term).nextElementSibling;

describe("replay card: before the first step", () => {
  it.each([
    [0, "0 steps"],
    [1, "1 step"],
    [2, "2 steps"],
  ])("counts %i steps as '%s'", (total, text) => {
    show(null, { total });

    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("lists the device types on the map", () => {
    show(null);

    expect(screen.getByLabelText("Device key")).toHaveTextContent("Devices");
  });

  it("has no device key for a map with no systems", () => {
    show(null, { nodes: [] });

    expect(screen.queryByLabelText("Device key")).not.toBeInTheDocument();
  });
});

describe("replay card: a step", () => {
  it("tells the step in plain language, with the analysts' wording for team audiences", () => {
    const s = boardStep();

    show(s, { showAnalystText: true });

    expect(screen.getByText(s.card.title)).toBeInTheDocument();
    expect(screen.getByText(s.card.management_text)).toBeInTheDocument();
    expect(screen.getByText(s.card.analyst_text!)).toBeInTheDocument();
  });

  it("keeps the analysts' wording from other audiences", () => {
    const s = boardStep();

    show(s);

    expect(screen.queryByText(s.card.analyst_text!)).not.toBeInTheDocument();
  });

  it("shows the analysts' wording once when there is no plain-language text (regression KD-45)", () => {
    const s = withCard(boardStep(), { management_text: "" });

    show(s, { showAnalystText: true });

    expect(screen.getAllByText(s.card.analyst_text!)).toHaveLength(1);
  });

  it("does not repeat wording the analysts and the plain text share", () => {
    const s = withCard(boardStep(), { analyst_text: "The same words", management_text: "The same words" });

    show(s, { showAnalystText: true });

    expect(screen.getAllByText("The same words")).toHaveLength(1);
  });

  it.each([
    ["delivery", "Delivery"],
    ["auth", "Sign-in"],
    ["credential", "Credential access"],
    ["exfil", "Exfiltration"],
    ["other", "Activity"],
    ["beaconing", "beaconing"],
  ])("names a %s step '%s'", (kind, label) => {
    show(withCard(boardStep(), { kind }));

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("says how many events a step groups", () => {
    show(withCard(boardStep(), { event_count: 2 }));

    expect(screen.getByText("2 events")).toBeInTheDocument();
  });

  it("gives no count for a step of one event", () => {
    show(withCard(boardStep(), { event_count: 1 }));

    expect(screen.queryByText(/events$/)).not.toBeInTheDocument();
  });

  it.each([
    ["second", "2026-09-21 13:58:40Z"],
    ["minute", "2026-09-21 13:58Z"],
    ["hour", "2026-09-21 13:00Z"],
    ["day", "2026-09-21"],
  ])("gives the time to the %s", (precision, when) => {
    show({ ...withCard(boardStep(), { precision }), t: "2026-09-21T13:58:40Z" });

    expect(detail("When")).toHaveTextContent(when);
  });

  it("says when a step's time is unknown", () => {
    show({ ...withCard(boardStep(), { time_unknown: true }), t: null });

    expect(screen.getByText("time unknown")).toBeInTheDocument();
    expect(detail("When")).toHaveTextContent("Time unknown");
  });

  it("names the technique, the report and its version, the actor and the account used", () => {
    const { technique, ttp, threat_actor, actor } = reportStep().card;

    show(reportStep());

    expect(detail("Technique")).toHaveTextContent(`${technique!.id} ${technique!.gloss}`);
    expect(detail("Report")).toHaveTextContent(`${ttp!.key}v${ttp!.version}`);
    expect(detail("Actor")).toHaveTextContent(threat_actor!);
    expect(detail("Who")).toHaveTextContent(actor!);
  });

  it("leaves out a report's version when it has none, and the account when it is the actor", () => {
    const s = reportStep();
    const step = withCard(s, { ttp: { ...s.card.ttp!, version: null }, actor: s.card.threat_actor! });

    show(step);

    expect(detail("Report")).toHaveTextContent(new RegExp(`^${s.card.ttp!.key}$`));
    expect(screen.queryByText("Who")).not.toBeInTheDocument();
  });

  it("links the board the step came from when the viewer may open it", () => {
    const board = boardStep().card.investigation!;

    show(boardStep(), { investigationHref: (id) => `/w/ws_1/i/${id}` });

    expect(screen.getByRole("link", { name: `#${board.number} ${board.title}` })).toHaveAttribute(
      "href",
      `/w/ws_1/i/${board.id}`,
    );
  });

  it.each([
    ["no links are offered", {}],
    ["the viewer may not open the board", { investigationHref: () => null }],
  ])("names the board without a link when %s", (_name, links) => {
    const board = boardStep().card.investigation!;

    show(boardStep(), links);

    expect(detail("Board")).toHaveTextContent(`#${board.number} ${board.title}`);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows an image of the evidence the viewer may open", () => {
    const thumb = { id: "ev_image", caption: "Screenshot of the lure", kind: "image" };

    show(withCard(boardStep(), { evidence_thumbs: [thumb] }), { evidenceHref: (id) => `/evidence/${id}` });

    expect(screen.getByRole("img", { name: thumb.caption })).toHaveAttribute("src", `/evidence/${thumb.id}`);
  });

  it.each([
    ["an image the viewer may not open", "image", "Image", () => null],
    ["a text excerpt", "text", "Text excerpt", (id: string) => `/evidence/${id}`],
    ["a file", "file", "File", (id: string) => `/evidence/${id}`],
  ])(
    "shows %s as a row across the card, naming its kind (regression: a narrow tile)",
    (_name, kind, label, evidenceHref) => {
      const thumb = { id: "ev_doc", caption: "Mail gateway log", kind };

      show(withCard(boardStep(), { evidence_thumbs: [thumb] }), { evidenceHref });

      expect(screen.queryByRole("img")).not.toBeInTheDocument();
      const row = screen.getByText(thumb.caption).closest("figure");
      expect(row).toHaveClass("rp-doc");
      expect(row).toHaveTextContent(label);
    },
  );
});
