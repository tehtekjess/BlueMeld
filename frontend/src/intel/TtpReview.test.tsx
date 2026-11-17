import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { emitLive, failOnce, mockApi, nth, renderPage, reply } from "../test/render";
import { TtpReview } from "./TtpReview";
import report from "../test/fixtures/api/intel-ttp-report-review.json";
import boardEvents from "../test/fixtures/api/investigation-events.json";
import boardObservables from "../test/fixtures/api/investigation-observables.json";
import cards from "../test/fixtures/api/investigation-cards.json";
import investigations from "../test/fixtures/api/intel-investigations.json";
import observable from "../test/fixtures/api/intel-observable.json";
import replaySample from "../test/fixtures/api/intel-version-replay.json";
import actors from "../test/fixtures/api/threat-actors.json";
import versionsSample from "../test/fixtures/api/ttp-report-versions.json";
import workspaces from "../test/fixtures/api/workspaces.json";
import canned from "../test/fixtures/api/intel-canned-questions.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import type { Me, ReturnedFeedback, TTPReport, Version } from "@shared/types";
import { analyst, findToast, never } from "./intelTestKit";
import { inReview, renderReview, withManagement } from "./review/reviewTestKit";

const me = meIntelLead as unknown as Me;

function open(t: unknown = report, who: Me = me) {
  const api = mockApi({
    "GET /ttp-reports/:id": t,
    "GET /workspaces": workspaces,
    "GET /threat-actors": actors,
    "GET /intel/canned-questions": canned,
    "GET /investigations/:id/events": boardEvents,
    "GET /investigations/:id/cards": [],
    "GET /investigations/:id/ttp-reports": [],
    "GET /investigations/:id/observables": [],
  });
  const view = renderPage(<TtpReview />, { me: who, path: "/t/:id", url: `/t/${report.id}` });
  return { api, ...view };
}

describe("Intel TTP review", () => {
  it("lists only the events the report cites in the stream's Events view (defect 30)", async () => {
    expect(report.events.length).toBeLessThan(boardEvents.length); // the board has more events than the report cites
    const { container } = open();
    fireEvent.click(await screen.findByRole("tab", { name: "Investigation stream" }));
    fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(container.querySelectorAll(".intel-events > li")).toHaveLength(report.events.length);
    const uncited = boardEvents.find((e) => !report.events.some((x) => x.id === e.id))!;
    expect(
      screen.queryByText(new RegExp(uncited.description_analyst.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))),
    ).not.toBeInTheDocument();
  });

  it("says who waived each item and at which stage (defect 31)", async () => {
    const [g1, g2] = report.stored_gaps;
    const t = {
      ...report,
      stored_gaps: [
        { ...g1, waived: true, waiver_reason: "NetFlow only", waived_by: "usr_alice", waived_by_name: "Alice Hunter" },
        {
          ...g2,
          source: "version",
          code: "v_systems",
          waived: true,
          waiver_reason: "Management reads the text",
          waived_by: me.user.id,
          waived_by_name: me.user.name,
        },
      ],
    };
    open(t);
    expect(await screen.findByText("Waived by Alice Hunter (team) at submit")).toBeInTheDocument();
    expect(
      screen.getByText(`Waived by ${me.user.name} (${me.org.labels.intel_cell} lead) in the version check`),
    ).toBeInTheDocument();
    expect(screen.queryByText("Waived by the team at submit")).not.toBeInTheDocument();
  });

  it("offers no empty Final actor choice and no team proposal (defects 32, 71)", async () => {
    open();
    const select = await screen.findByLabelText<HTMLSelectElement>("Final actor");
    expect(select).toBeEnabled();
    expect(within(select).queryByRole("option", { name: "Choose an actor…" })).not.toBeInTheDocument();
    const proposal = actors.find((a) => a.curation === "proposed")!;
    expect(within(select).getByRole("option", { name: `${proposal.name} (proposed: curate it first)` })).toBeDisabled();
    expect(within(select).getByRole("option", { name: new RegExp(`^${report.threat_actor.name}`) })).toBeEnabled();
  });

  it("titles the assessment with the organization's label (defect 60)", async () => {
    const relabeled: Me = { ...me, org: { ...me.org, labels: { ...me.org.labels, intel_cell: "Threat desk" } } };
    const { container } = open(
      { ...report, intel_assessment: "Consistent with the cluster's exfiltration tooling." },
      relabeled,
    );
    await screen.findAllByText("Consistent with the cluster's exfiltration tooling.");
    expect(
      within(container.querySelector<HTMLElement>(".ttpview")!).getByText("Threat desk assessment"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Fusion cell assessment/)).not.toBeInTheDocument();
  });
});

const versions = versionsSample as unknown as Version[];
const version = nth(versions, 0);
const mainPane = () => screen.getByRole("region", { name: "TTP report" });
const findMainPane = () => screen.findByRole("region", { name: "TTP report" });
const calloutOf = (el: HTMLElement) => el.closest<HTMLElement>(".callout")!;
const feedback = (over: Partial<ReturnedFeedback> = {}): ReturnedFeedback => ({
  stage_label: me.org.labels.intel_cell,
  feedback: "Attach the proxy log.",
  questions: ["Which proxy saw it?"],
  at: "2026-10-01T12:00:00Z",
  ...over,
});

async function openTab(name: string, t: TTPReport = inReview, who: Me = me, routes: Record<string, unknown> = {}) {
  const api = renderReview(t, who, routes);
  fireEvent.click(await screen.findByRole("tab", { name }));
  return api;
}

describe("Intel TTP review: loading and errors", () => {
  it("shows a spinner while the report loads", () => {
    renderReview(inReview, me, { "GET /ttp-reports/:id": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("says the report was not found when the API refuses it", async () => {
    renderReview(inReview, me, { "GET /ttp-reports/:id": reply(404, { detail: "No such TTP report" }) });

    expect(await screen.findByText("TTP report not found")).toBeInTheDocument();
    expect(screen.getByText("No such TTP report")).toBeInTheDocument();
    expect(screen.queryByTestId("error-boundary")).not.toBeInTheDocument();
  });

  it("shows a load error, not 'TTP report not found', when the report fails for another reason", async () => {
    renderReview(inReview, me, { "GET /ttp-reports/:id": reply(500, { detail: "Database unavailable" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load this TTP report");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByText("TTP report not found")).not.toBeInTheDocument();
  });

  it("reloads the report when its board publishes a change", async () => {
    const api = renderReview(inReview, me);
    await screen.findByRole("tab", { name: "Report" });
    const loads = api.called(`GET /ttp-reports/${inReview.id}`).length;

    await waitFor(() => emitLive(`inv:${inReview.investigation_id}`, "ttp_report"));

    await waitFor(() => expect(api.called(`GET /ttp-reports/${inReview.id}`).length).toBeGreaterThan(loads));
  });

  it("loads the report again on Try again", async () => {
    const api = renderReview(inReview, me, { "GET /ttp-reports/:id": failOnce(inReview) });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("tab", { name: "Report" })).toBeInTheDocument();
    expect(api.called(`GET /ttp-reports/${inReview.id}`)).toHaveLength(2);
  });
});

describe("Intel TTP review: notes under the header", () => {
  it("says who returned the report and why, with their questions", async () => {
    renderReview({ ...inReview, raw_status: "returned", returned_feedback: feedback() });

    const note = calloutOf(await screen.findByText(`Returned by ${me.org.labels.intel_cell}`));
    expect(within(note).getByText("Attach the proxy log.")).toBeInTheDocument();
    expect(within(note).getByRole("listitem")).toHaveTextContent("Which proxy saw it?");
  });

  it("says which version Management recalled", async () => {
    const recalled = feedback({ stage_label: "Management", recall: true, version: 2, feedback: "", questions: [] });
    renderReview({ ...inReview, raw_status: "returned", returned_feedback: recalled });

    const note = calloutOf(await screen.findByText("v2 recalled by Management"));
    expect(within(note).queryByRole("list")).not.toBeInTheDocument();
  });

  it.each([
    ["with its reason", "Duplicate of BLUE1-T5", "Withdrawn: Duplicate of BLUE1-T5."],
    ["without a reason", null, "Withdrawn."],
  ])("says the report was withdrawn, %s", async (_how, reason, text) => {
    renderReview({ ...inReview, raw_status: "withdrawn", withdrawn_reason: reason });

    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("links to the version Management has, and tells the lead how to recall it", async () => {
    renderReview(withManagement, me);

    const link = await screen.findByRole("link", { name: `v${withManagement.current_version!.number}` });
    expect(link).toHaveAttribute("href", `/versions/${withManagement.current_version!.id}`);
    expect(calloutOf(link)).toHaveTextContent("Recall the version from the Versions tab if it needs correction.");
  });

  it("does not tell an analyst to recall the version", async () => {
    renderReview(withManagement, analyst);

    const link = await screen.findByRole("link", { name: `v${withManagement.current_version!.number}` });
    expect(calloutOf(link)).not.toHaveTextContent(/Recall the version/);
  });
});

describe("Intel TTP review: the report", () => {
  it("opens the report's actor", async () => {
    renderReview();

    fireEvent.click(
      within(await findMainPane()).getByRole("button", { name: new RegExp(inReview.threat_actor!.name) }),
    );

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
  });

  it("opens an investigation the report draws on", async () => {
    renderReview();
    const origin = nth(inReview.investigations, 0);

    fireEvent.click(within(await findMainPane()).getByRole("button", { name: `#${origin.number} ${origin.title}` }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
  });

  it("opens an observable the report cites", async () => {
    const obs = nth(inReview.observables, 0);
    const api = renderReview(inReview, me, { "GET /observables/:id": { ...observable, id: obs.observable_id } });

    fireEvent.click(nth(within(await findMainPane()).getAllByRole("button", { name: new RegExp(obs.value) }), 0));

    expect(await screen.findByRole("heading", { name: "Observable" })).toBeInTheDocument();
    expect(api.called(`GET /observables/${obs.observable_id}`)).toHaveLength(1);
  });
});

describe("Intel TTP review: the investigation stream", () => {
  const anchored = cards.find((c) => c.ttp_report_id === inReview.id)!;
  // The Intel cell's note on the board, anchored to no report; its observable chip splits the text.
  const intel = cards.find((c) => c.kind === "intel" && !c.ttp_report_id)!;
  const intelNote = new RegExp(intel.body.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  it("shows the report's own thread first, and every card on request", async () => {
    await openTab("Investigation stream");

    expect(await within(mainPane()).findByText(anchored.body)).toBeInTheDocument();
    expect(within(mainPane()).queryByText(intelNote)).not.toBeInTheDocument();
    fireEvent.click(within(mainPane()).getByRole("tab", { name: "All cards" }));
    expect(await within(mainPane()).findByText(intelNote)).toBeInTheDocument();
  });

  it.each([
    ["On this report", "No cards on this report yet"],
    ["All cards", "The board is empty"],
  ])("says when %s has no cards", async (view, empty) => {
    await openTab("Investigation stream", inReview, me, { "GET /investigations/:id/cards": [] });

    fireEvent.click(within(mainPane()).getByRole("tab", { name: view }));

    expect(await within(mainPane()).findByText(empty)).toBeInTheDocument();
  });

  it("links to the board and to the other investigations the report draws from", async () => {
    const others = [nth(investigations, 2), nth(investigations, 3)].map(({ id, number, title }) => ({
      id,
      number,
      title,
      status: "open",
    }));
    const drawn = { ...inReview, investigations: [...inReview.investigations, ...others] };
    await openTab("Investigation stream", drawn);

    expect(within(mainPane()).getByRole("link", { name: "Open the board" })).toHaveAttribute(
      "href",
      `/b/${inReview.investigation_id}`,
    );
    const also = within(mainPane()).getByText(/Also drawn from:/);
    expect(also).toHaveTextContent(`#${others[0]!.number} ${others[0]!.title}, #${others[1]!.number}`);
    expect(within(also).getByRole("link", { name: `#${others[1]!.number} ${others[1]!.title}` })).toHaveAttribute(
      "href",
      `/b/${others[1]!.id}`,
    );
  });

  it("says when the report cites no events", async () => {
    await openTab("Investigation stream", { ...inReview, events: [] });

    fireEvent.click(within(mainPane()).getByRole("tab", { name: "Events" }));

    expect(within(mainPane()).getByText("The report cites no events.")).toBeInTheDocument();
  });

  it("opens one of the board's observables", async () => {
    const obs = nth(boardObservables, 0);
    const api = await openTab("Investigation stream", inReview, me, {
      "GET /observables/:id": { ...observable, id: obs.observable_id, value: obs.value },
    });
    fireEvent.click(within(mainPane()).getByRole("tab", { name: "Observables" }));

    fireEvent.click(await within(mainPane()).findByRole("button", { name: new RegExp(obs.value) }));

    expect(await screen.findByRole("heading", { name: "Observable" })).toBeInTheDocument();
    expect(api.called(`GET /observables/${obs.observable_id}`)).toHaveLength(1);
  });
});

describe("Intel TTP review: versions", () => {
  it("shows a spinner while the versions load", async () => {
    await openTab("Versions", inReview, me, { "GET /ttp-reports/:id/versions": never });

    expect(within(mainPane()).getByText("Loading…")).toBeInTheDocument();
  });

  it("says there are no versions until the report is forwarded to Management", async () => {
    await openTab("Versions", inReview, me, { "GET /ttp-reports/:id/versions": [] });

    expect(await within(mainPane()).findByText("No versions yet")).toBeInTheDocument();
    expect(
      within(mainPane()).getByText("A version is created when the report is forwarded to Management."),
    ).toBeInTheDocument();
  });

  it("shows a load error with Try again, which reloads the versions", async () => {
    const api = await openTab("Versions", inReview, me, {
      "GET /ttp-reports/:id/versions": reply(500, { detail: "Server error" }),
    });

    const error = await within(mainPane()).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the versions");
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called(`GET /ttp-reports/${inReview.id}/versions`)).toHaveLength(2);
  });

  it("lists each version with its state, marking, author and change note", async () => {
    await openTab("Versions", withManagement);

    const link = await within(mainPane()).findByRole("link", { name: `v${version.number}` });
    expect(link).toHaveAttribute("href", `/versions/${version.id}`);
    const item = link.closest("li")!;
    expect(item).toHaveTextContent("awaiting decision");
    expect(item).toHaveTextContent(`TLP:${version.tlp}`);
    expect(item).toHaveTextContent(version.created_by_name!);
    expect(within(item).getByText(version.change_note)).toBeInTheDocument();
  });

  it("says why a version was returned or recalled", async () => {
    const returned = { ...version, state: "returned", return_feedback: "Name the second host." };
    const recalled = { ...version, id: `${version.id}_2`, number: 2, state: "recalled", recall_reason: "Wrong actor" };
    await openTab("Versions", withManagement, me, { "GET /ttp-reports/:id/versions": [recalled, returned] });

    expect(await within(mainPane()).findByText("Returned: Name the second host.")).toBeInTheDocument();
    expect(within(mainPane()).getByText("Recalled: Wrong actor")).toBeInTheDocument();
  });

  it.each([
    ["pending", "the lead", me, 1],
    ["accepted", "the lead", me, 1],
    ["returned", "the lead", me, 0],
    ["recalled", "the lead", me, 0],
    ["superseded", "the lead", me, 0],
    ["pending", "an analyst", analyst, 0],
  ] as const)("on a %s version, offers %s Recall %i time(s)", async (state, _who, who, offered) => {
    await openTab("Versions", withManagement, who, { "GET /ttp-reports/:id/versions": [{ ...version, state }] });

    await within(mainPane()).findByRole("link", { name: `v${version.number}` });

    expect(within(mainPane()).queryAllByRole("button", { name: "Recall" })).toHaveLength(offered);
  });

  it("recalls a version with a reason and reloads the report", async () => {
    const api = await openTab("Versions", withManagement, me, { "POST /intel/versions/:id/recall": {} });
    fireEvent.click(await within(mainPane()).findByRole("button", { name: "Recall" }));
    const dialog = screen.getByRole("dialog");

    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "The actor is wrong" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Recall version" }));

    expect(await findToast(`v${version.number} recalled; Management has been notified`)).toBeInTheDocument();
    expect(api.called(`POST /intel/versions/${version.id}/recall`)[0]?.body).toEqual({ reason: "The actor is wrong" });
    await expect.poll(() => api.called(`GET /ttp-reports/${withManagement.id}`).length).toBeGreaterThan(1);
  });

  it("replays a version as Management sees it", async () => {
    const api = await openTab("Versions", withManagement, me, {
      "GET /versions/:id/replay": { ...replaySample, steps: [] },
    });

    fireEvent.click(await within(mainPane()).findByRole("button", { name: "Replay" }));

    const overlay = screen.getByRole("dialog", { name: `Replay: ${version.title} · v${version.number}` });
    expect(await within(overlay).findByText("No events to replay yet.")).toBeInTheDocument();
    expect(api.called(`GET /versions/${version.id}/replay`)).toHaveLength(1);
  });
});
