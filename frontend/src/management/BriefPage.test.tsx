import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, renderPage, reply } from "../test/render";
import { BriefPage } from "./BriefPage";
import { me, toasts, withLabels } from "./managementTestKit";
import briefFixture from "../test/fixtures/api/intel-brief-version.json";
import replay from "../test/fixtures/api/management-brief-version-replay.json";
import type { BriefVersion, Me, Version } from "@shared/types";

vi.mock("@shared/map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./managementTestKit")).FakeCanvas }));

const brief = briefFixture as unknown as BriefVersion;
const actor = brief.threat_actor!;
const elsewhere = { id: "ta_kitten", name: "ALPHA KITTEN", is_default: false };
const [firstReport, secondReport] = brief.versions!;
/** A report of the brief, as since attributed to another actor. */
const movedAway = (v: Version) => ({
  ttp_report_id: v.ttp_report_id,
  key: v.key,
  attack_id: v.attack_id,
  to: elsewhere,
});
const url = `/briefs/${brief.id}`;

function open(b: BriefVersion | ReturnType<typeof reply> = brief, routes: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({ "GET /actor-brief-versions/:id": b, "GET /teams": [], ...routes });
  renderPage(<BriefPage />, { me: who, path: "/briefs/:id", url });
  return api;
}

describe("Management actor brief", () => {
  it("shows the brief, who published it, its footprint and the reports it covers", async () => {
    open();
    expect(await screen.findByRole("heading", { name: new RegExp(actor.name) })).toBeInTheDocument();
    expect(screen.getByText(`Brief v${brief.number}`)).toBeInTheDocument();
    expect(screen.getByText(/^Published .* by Ian Walsh$/)).toBeInTheDocument();
    expect(screen.getByText(brief.change_note)).toBeInTheDocument();
    expect(screen.getByText(brief.brief_text!)).toBeInTheDocument();
    expect(
      screen.getByText(`The ${brief.report_count} reports this brief covers, frozen at publication`),
    ).toBeInTheDocument();
    const reports = screen.getByRole("heading", { name: "Reports in this brief" }).closest("section")!;
    expect(
      within(reports)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(brief.versions!.map((v) => `/v/${v.id}`));
    expect(screen.getByRole("heading", { name: "What it did" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Where" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: new RegExp(actor.name) })).toHaveAttribute("href", `/actors/${actor.id}`);
  });

  it("acknowledges the brief", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(brief, { "POST /management/actor-brief-versions/:id/acknowledge": {} });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    expect(await within(toasts()).findByText("Acknowledged")).toBeInTheDocument();
    expect(api.called(`POST /management/actor-brief-versions/${brief.id}/acknowledge`)).toHaveLength(1);
    await waitFor(() => expect(api.called(`GET /actor-brief-versions/${brief.id}`)).toHaveLength(2));
  });

  it("says why acknowledging failed and keeps the button", async () => {
    const user = userEvent.setup({ delay: null });
    open(brief, {
      "POST /management/actor-brief-versions/:id/acknowledge": reply(403, { detail: "Above your TLP clearance" }),
    });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    expect(await within(toasts()).findByText("Above your TLP clearance")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Acknowledge" })).toBeEnabled();
  });

  it("shows that this user acknowledged the brief", async () => {
    open({ ...brief, acknowledged: true });
    expect(await screen.findByText("You acknowledged this brief")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Acknowledge" })).not.toBeInTheDocument();
  });

  it("says one of its reports has since moved to another actor", async () => {
    open({ ...brief, moved: [movedAway(firstReport!)] });
    expect(
      await screen.findByText("Since this brief was published, one of its reports was attributed to another actor."),
    ).toBeInTheDocument();
    expect(screen.getByText(/now belongs to ALPHA KITTEN\. The brief itself is unchanged/)).toHaveTextContent(
      `${firstReport!.key} now belongs to ALPHA KITTEN.`,
    );
  });

  it("groups several moved reports by the actor they moved to", async () => {
    open({
      ...brief,
      moved: [movedAway(firstReport!), movedAway(secondReport!)],
    });
    expect(await screen.findByText(/2 of its reports were attributed to another actor/)).toBeInTheDocument();
    expect(
      screen.getByText(`${firstReport!.key}, ${secondReport!.key} now belong to ALPHA KITTEN`, { exact: false }),
    ).toBeInTheDocument();
  });

  it("names the organization's cell when the publisher is unknown, and copes without an actor or text", async () => {
    open(
      { ...brief, published_by_name: null, threat_actor: undefined, brief_text: "", versions: [], change_note: "" },
      {},
      withLabels({ intel_cell: "CTIA cell" }),
    );
    expect(await screen.findByRole("heading", { name: "Actor brief" })).toBeInTheDocument();
    expect(screen.getByText(/^Published .* by the CTIA cell$/)).toBeInTheDocument();
    expect(screen.getByText("No text.")).toBeInTheDocument();
    expect(screen.getByText("No reports within your TLP clearance.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Threat actors/ })).toHaveAttribute("href", "/actors");
  });

  it("replays the brief as published, and closes", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(brief, { "GET /actor-brief-versions/:id/replay": replay });
    await user.click(await screen.findByRole("button", { name: /Replay as briefed/ }));
    const overlay = screen.getByRole("dialog", { name: `Replay of brief v${brief.number}` });
    expect(within(overlay).getByText(`${actor.name} · brief v${brief.number}`)).toBeInTheDocument();
    expect(await within(overlay).findByText(replay.enclaves[0]!.name)).toBeInTheDocument();
    expect(api.called(`GET /actor-brief-versions/${brief.id}/replay`)).toHaveLength(1);
    await user.click(within(overlay).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says the replay could not load", async () => {
    const user = userEvent.setup({ delay: null });
    open(brief, { "GET /actor-brief-versions/:id/replay": reply(500, { detail: "Internal Server Error" }) });
    await user.click(await screen.findByRole("button", { name: /Replay as briefed/ }));
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the replay");
    expect(error).toHaveTextContent("Internal Server Error");
    await user.click(screen.getAllByRole("button", { name: "Close" })[1]!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("loads the replay again on Try again", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(brief, { "GET /actor-brief-versions/:id/replay": failOnce(replay) });
    await user.click(await screen.findByRole("button", { name: /Replay as briefed/ }));
    const overlay = screen.getByRole("dialog", { name: `Replay of brief v${brief.number}` });
    const error = await within(overlay).findByTestId("load-error");

    await user.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(overlay).findByText(replay.enclaves[0]!.name)).toBeInTheDocument();
    expect(api.called(`GET /actor-brief-versions/${brief.id}/replay`)).toHaveLength(2);
  });

  it("says the brief is not available on 404", async () => {
    open(reply(404, { detail: "Brief not found" }));
    expect(await screen.findByText("This brief is not available")).toBeInTheDocument();
  });

  it("shows a load error with Try again when the brief fails to load", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(reply(500, { detail: "Internal Server Error" }));
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load this brief");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called(`GET /actor-brief-versions/${brief.id}`)).toHaveLength(2));
  });

  it("shows a spinner while the brief loads", () => {
    open();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});
