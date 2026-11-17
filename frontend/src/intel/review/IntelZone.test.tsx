import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { mockApi, renderPage, reply, type ApiCall } from "../../test/render";
import actors from "../../test/fixtures/api/threat-actors.json";
import observable from "../../test/fixtures/api/intel-observable.json";
import type { Gap, ReturnedFeedback, TTPReport, TTPReportObservable } from "@shared/types";
import { analyst, fieldControl, findToast, lead } from "../intelTestKit";
import { ik } from "../keys";
import { TtpReview } from "../TtpReview";
import { inReview, renderReview, reviewRoutes, withManagement } from "./reviewTestKit";

const cell = lead.org.labels.intel_cell;
const unknownActor = actors.find((a) => a.name === "Unknown actor")!;
const patch = (t: TTPReport = inReview) => `PATCH /intel/ttp-reports/${t.id}`;
const zone = () => screen.getByRole("complementary");
const field = (label: string) => fieldControl(zone(), label);
const savedAs = (changes: Partial<TTPReport>) => (call: ApiCall) => ({
  ...inReview,
  ...changes,
  ...(call.body as object),
});
const commentBox = () => within(zone()).getByPlaceholderText("Ask for context, suggest a pivot… (Ctrl+Enter to post)");

/** A fake server for one report: GET answers it as last saved, PATCH saves the body into it. */
function reportServer(t: TTPReport): Record<string, unknown> {
  let saved = t;
  return {
    "GET /ttp-reports/:id": () => saved,
    "PATCH /intel/ttp-reports/:id": (call: ApiCall) => {
      saved = { ...saved, ...(call.body as Partial<TTPReport>), updated_at: "2026-10-03T09:00:00Z" };
      return saved;
    },
  };
}

async function openZone(t: TTPReport = inReview, me = lead, routes: Record<string, unknown> = {}) {
  const api = renderReview(t, me, routes);
  await screen.findByRole("complementary");
  return api;
}

describe("Intel zone: assessment and marking", () => {
  it("saves only the fields the lead changed", async () => {
    const api = await openZone(inReview, lead, reportServer(inReview));

    fireEvent.change(field(`${cell} assessment`), { target: { value: "Matches the cluster's tooling." } });
    fireEvent.change(within(zone()).getByRole("combobox", { name: "TLP" }), { target: { value: "GREEN" } });
    fireEvent.change(field("Text for Management"), { target: { value: "Files left for an outside server." } });
    expect(within(zone()).getByText("3 unsaved changes")).toBeInTheDocument();
    fireEvent.click(within(zone()).getByRole("button", { name: "Save" }));

    expect(await findToast("Intel zone saved")).toBeInTheDocument();
    expect(api.called(patch())[0]?.body).toEqual({
      intel_assessment: "Matches the cluster's tooling.",
      tlp: "GREEN",
      management_text: "Files left for an outside server.",
    });
    expect(within(zone()).queryByText(/unsaved change/)).not.toBeInTheDocument();
    expect(within(zone()).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(field(`${cell} assessment`)).toHaveValue("Matches the cluster's tooling.");
    expect(within(screen.getByRole("banner")).getByText("TLP:GREEN")).toBeInTheDocument();
  });

  it("lets an analyst edit the assessment, but leaves the management text to the lead", async () => {
    const api = await openZone(inReview, analyst, { "PATCH /intel/ttp-reports/:id": savedAs({}) });
    expect(field("Text for Management")).toBeDisabled();
    expect(within(zone()).getByText("Drafted by the team; the Intel cell lead finalizes it.")).toBeInTheDocument();

    fireEvent.change(field("Intel cell assessment"), { target: { value: "Likely the same operator." } });
    expect(within(zone()).getByText("1 unsaved change")).toBeInTheDocument();
    fireEvent.click(within(zone()).getByRole("button", { name: "Save" }));

    await expect.poll(() => api.called(patch())).toHaveLength(1);
    expect(api.called(patch())[0]?.body).toEqual({ intel_assessment: "Likely the same operator." });
  });

  it("sends an emptied marking as null", async () => {
    const marked = { ...inReview, tlp: "AMBER" };
    const api = await openZone(marked, lead, { "PATCH /intel/ttp-reports/:id": savedAs({}) });

    fireEvent.change(within(zone()).getByRole("combobox", { name: "TLP" }), { target: { value: "" } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Save" }));

    await expect.poll(() => api.called(patch())).toHaveLength(1);
    expect(api.called(patch())[0]?.body).toEqual({ tlp: null });
  });

  it("discards unsaved edits", async () => {
    const api = await openZone();
    fireEvent.change(field(`${cell} assessment`), { target: { value: "Draft thought" } });

    fireEvent.click(within(zone()).getByRole("button", { name: "Discard" }));

    expect(field(`${cell} assessment`)).toHaveValue(inReview.intel_assessment);
    expect(within(zone()).queryByText(/unsaved change/)).not.toBeInTheDocument();
    expect(api.called(patch())).toEqual([]);
  });

  it("keeps the edits and says why when the save fails", async () => {
    await openZone(inReview, lead, {
      "PATCH /intel/ttp-reports/:id": reply(422, { detail: [{ msg: "The assessment is too long" }] }),
    });
    fireEvent.change(field(`${cell} assessment`), { target: { value: "A very long assessment" } });

    fireEvent.click(within(zone()).getByRole("button", { name: "Save" }));

    expect(await findToast("The assessment is too long")).toBeInTheDocument();
    expect(field(`${cell} assessment`)).toHaveValue("A very long assessment");
    expect(within(zone()).getByText("1 unsaved change")).toBeInTheDocument();
  });

  it("takes the report's fresh values when it reloads and nothing is unsaved", async () => {
    let current = inReview;
    await openZone(inReview, lead, {
      "GET /ttp-reports/:id": () => current,
      "POST /intel/ttp-reports/:id/comments": {},
    });
    current = { ...inReview, intel_assessment: "Assessed by Ivy", updated_at: "2026-10-03T09:00:00Z" };

    fireEvent.change(commentBox(), { target: { value: "Any proxy logs?" } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Post" }));

    await waitFor(() => expect(field(`${cell} assessment`)).toHaveValue("Assessed by Ivy"));
  });

  it("keeps unsaved edits when the report reloads", async () => {
    let current = inReview;
    const api = await openZone(inReview, lead, {
      "GET /ttp-reports/:id": () => current,
      "POST /intel/ttp-reports/:id/comments": {},
    });
    fireEvent.change(field("Rationale"), { target: { value: "Same lure" } });
    current = { ...inReview, intel_assessment: "Assessed by Ivy", updated_at: "2026-10-03T09:00:00Z" };

    fireEvent.change(commentBox(), { target: { value: "Any proxy logs?" } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Post" }));

    await expect.poll(() => api.called(`GET /ttp-reports/${inReview.id}`)).toHaveLength(2);
    expect(field("Rationale")).toHaveValue("Same lure");
    expect(within(zone()).getByText(/unsaved change/)).toBeInTheDocument();
  });

  it("shows the fresh values in the fields not edited when the report reloads (regression KD-27)", async () => {
    let current = inReview;
    const api = await openZone(inReview, lead, {
      "GET /ttp-reports/:id": () => current,
      "POST /intel/ttp-reports/:id/comments": {},
    });
    fireEvent.change(field("Rationale"), { target: { value: "Same lure" } });
    current = { ...inReview, intel_assessment: "Assessed by Ivy", updated_at: "2026-10-03T09:00:00Z" };

    fireEvent.change(commentBox(), { target: { value: "Any proxy logs?" } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Post" }));

    await expect.poll(() => api.called(`GET /ttp-reports/${inReview.id}`)).toHaveLength(2);
    await waitFor(() => expect(field(`${cell} assessment`)).toHaveValue("Assessed by Ivy"));
    expect(field("Rationale")).toHaveValue("Same lure");
    expect(within(zone()).getByText("1 unsaved change")).toBeInTheDocument();
  });

  it("saves only the field edited when the report reloaded with someone else's change meanwhile (regression KD-27)", async () => {
    let current = inReview;
    const api = await openZone(inReview, lead, {
      "GET /ttp-reports/:id": () => current,
      "POST /intel/ttp-reports/:id/comments": {},
      "PATCH /intel/ttp-reports/:id": savedAs({}),
    });
    fireEvent.change(field("Rationale"), { target: { value: "Same lure" } });
    current = { ...inReview, intel_assessment: "Assessed by Ivy", updated_at: "2026-10-03T09:00:00Z" };
    fireEvent.change(commentBox(), { target: { value: "Any proxy logs?" } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Post" }));
    await expect.poll(() => api.called(`GET /ttp-reports/${inReview.id}`)).toHaveLength(2);

    fireEvent.change(field("Rationale"), { target: { value: "Same lure and C2" } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Save" }));

    await expect.poll(() => api.called(patch())).toHaveLength(1);
    expect(api.called(patch())[0]?.body).toEqual({ attribution_rationale: "Same lure and C2" });
  });
});

describe("Intel zone: attribution", () => {
  it("saves a new final actor, confidence and rationale", async () => {
    const api = await openZone(inReview, lead, { "PATCH /intel/ttp-reports/:id": savedAs({}) });

    fireEvent.change(screen.getByLabelText("Final actor"), { target: { value: unknownActor.id } });
    fireEvent.change(field("Attribution confidence"), { target: { value: "likely" } });
    fireEvent.change(field("Rationale"), { target: { value: "No overlap with the known clusters" } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Save" }));

    await expect.poll(() => api.called(patch())).toHaveLength(1);
    expect(api.called(patch())[0]?.body).toEqual({
      threat_actor_id: unknownActor.id,
      attribution_confidence: "likely",
      attribution_rationale: "No overlap with the known clusters",
    });
  });

  it("shows a load error, not a blank final actor, when the actors fail to load", async () => {
    await openZone(inReview, lead, { "GET /threat-actors": reply(500, { detail: "Server error" }) });

    const error = await within(zone()).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the threat actors");
    expect(error).toHaveTextContent("Server error");
    expect(within(zone()).queryByRole("combobox", { name: "Final actor" })).not.toBeInTheDocument();
  });

  it("names the final actor picker by its label alone (regression: the picker's own name hid the label)", async () => {
    await openZone(inReview, lead);

    expect(await screen.findByLabelText("Final actor")).toHaveAccessibleName("Final actor");
  });

  it("shows the team's attribution", async () => {
    await openZone();

    const line = within(zone()).getByText(/Team attribution:/);
    expect(line).toHaveTextContent(inReview.threat_actor!.name);
  });

  it("lets the lead edit a report Management has, but move its actor only by re-attributing", async () => {
    await openZone(withManagement, lead);

    expect(
      within(zone()).getByText(/Management has this report: use Re-attribute to move it\. A new version/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Final actor")).toBeDisabled();
    expect(field("Attribution confidence")).toBeDisabled();
    expect(field(`${cell} assessment`)).toBeEnabled();
    expect(field("Text for Management")).toBeEnabled();
    expect(within(zone()).getByRole("button", { name: "Re-attribute…" })).toBeEnabled();
  });

  it("tells an analyst only the lead can change a report Management has", async () => {
    await openZone(withManagement, analyst);

    expect(
      within(zone()).getByText("With Management: only the Intel cell lead can change the Intel zone now."),
    ).toBeInTheDocument();
    const move = within(zone()).getByRole("button", { name: "Re-attribute…" });
    expect(move).toBeDisabled();
    expect(move).toHaveAttribute("title", "Management has this report: the Intel cell lead re-attributes it");
    expect(field("Intel cell assessment")).toBeDisabled();
    expect(within(zone()).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it.each([
    { status: "external_review", who: "an analyst", attributes: true, moves: true, me: analyst },
    { status: "accepted", who: "an analyst", attributes: false, moves: false, me: analyst },
    { status: "accepted", who: "the lead", attributes: false, moves: true, me: lead },
  ] as const)(
    "on a report that is $status, $who may set the final actor ($attributes) and re-attribute it ($moves)",
    async ({ status, attributes, moves, me }) => {
      await openZone({ ...inReview, raw_status: status, status_label: { ...inReview.status_label, code: status } }, me);

      const finalActor = await screen.findByLabelText("Final actor");
      expect(finalActor.matches(":disabled")).toBe(!attributes);
      expect(field("Attribution confidence").matches(":disabled")).toBe(!attributes);
      expect(field("Rationale").matches(":disabled")).toBe(!attributes);
      expect(within(zone()).getByRole("button", { name: "Re-attribute…" }).matches(":disabled")).toBe(!moves);
    },
  );

  it("re-attributes the report and reloads it", async () => {
    const api = await openZone(inReview, lead, {
      "POST /intel/ttp-reports/reattribute": { threat_actor: unknownActor, results: [{ outcome: "updated" }] },
    });

    fireEvent.click(within(zone()).getByRole("button", { name: "Re-attribute…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: `Re-attribute ${inReview.key}` })).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Move to"), { target: { value: unknownActor.id } });
    fireEvent.change(within(dialog).getByPlaceholderText(/Different infrastructure/), {
      target: { value: "Different tooling" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move 1 to this actor" }));

    expect(await findToast(`1 report moved to ${unknownActor.name}`)).toBeInTheDocument();
    expect(api.called("POST /intel/ttp-reports/reattribute")[0]?.body).toEqual({
      ttp_report_ids: [inReview.id],
      threat_actor_id: unknownActor.id,
      attribution_confidence: "suspected",
      rationale: "Different tooling",
    });
    await expect.poll(() => api.called(`GET /ttp-reports/${inReview.id}`).length).toBeGreaterThan(1);
  });
});

describe("Intel zone: status", () => {
  it("asks to claim a submitted report, and claims it from the zone", async () => {
    const submitted = { ...inReview, raw_status: "submitted" as const };
    const api = await openZone(submitted, analyst, { "POST /intel/ttp-reports/:id/claim": {} });
    const callout = within(zone())
      .getByText(/Submitted and not yet claimed/)
      .closest("div")!;

    fireEvent.click(within(callout).getByRole("button", { name: "Claim" }));

    expect(await findToast("Claimed: the report is in Intel cell review")).toBeInTheDocument();
    expect(api.called(`POST /intel/ttp-reports/${inReview.id}/claim`)).toHaveLength(1);
  });

  it.each([
    ["returned", { code: "returned", label: "Returned", stage: null }],
    ["draft", { code: "draft", label: "Draft", stage: null }],
    ["accepted", { code: "accepted", label: "Accepted (v1)", stage: null }],
  ] as const)("is read-only while the report is %s", async (status, label) => {
    await openZone({ ...inReview, raw_status: status, status_label: label });

    expect(
      within(zone()).getByText(
        `The report is ${label.label.toLowerCase()}; the Intel zone is read-only until it is submitted again.`,
      ),
    ).toBeInTheDocument();
    expect(field(`${cell} assessment`)).toBeDisabled();
    expect(within(zone()).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("offers no re-attribution of a withdrawn report", async () => {
    await openZone({
      ...inReview,
      raw_status: "withdrawn",
      status_label: { ...inReview.status_label, label: "Withdrawn" },
    });

    expect(within(zone()).getByText(/The report is withdrawn; the Intel zone is read-only/)).toBeInTheDocument();
    expect(within(zone()).queryByRole("button", { name: "Re-attribute…" })).not.toBeInTheDocument();
  });

  it.each([
    ["returned", false, "Last returned by Management"],
    ["recalled", true, "Last recalled by Management"],
  ])("recalls the last time the report was %s while it is under review again", async (_how, recall, text) => {
    const feedback: ReturnedFeedback = {
      stage_label: "Management",
      feedback: "Name the second host.",
      questions: ["Which host received the archive?"],
      at: "2026-10-01T12:00:00Z",
      version: 1,
      recall,
    };
    await openZone({ ...inReview, returned_feedback: feedback });

    const last = within(zone()).getByText(new RegExp(text)).closest("div")!;
    expect(last).toHaveTextContent("(v1)");
    expect(within(last).getByText("Name the second host.")).toBeInTheDocument();
    expect(within(last).getByRole("listitem")).toHaveTextContent("Which host received the archive?");
  });
});

describe("Intel zone: IOC vetting", () => {
  const ioc = inReview.observables[0]!;
  const candidate: TTPReportObservable = { ...ioc, ioc: "candidate" };
  const vetting = () =>
    within(zone())
      .getByText(/^IOC vetting/)
      .closest("section")!;

  it("lists each observable once and counts the candidates", async () => {
    await openZone({ ...inReview, observables: [candidate, { ...candidate, field_key: "", field_label: "" }] });

    expect(within(vetting()).getByText("1 candidate")).toBeInTheDocument();
    expect(within(vetting()).getAllByRole("listitem")).toHaveLength(1);
    expect(within(vetting()).getByText(candidate.field_label)).toBeInTheDocument();
  });

  it("counts several candidates and labels a supporting observable", async () => {
    const other = { ...candidate, observable_id: observable.id, value: observable.value, field_label: "" };
    await openZone({ ...inReview, observables: [candidate, other] });

    expect(within(vetting()).getByText("2 candidates")).toBeInTheDocument();
    expect(within(vetting()).getByText("Supporting")).toBeInTheDocument();
  });

  it("confirms a candidate as an IOC and reloads the report", async () => {
    const api = await openZone({ ...inReview, observables: [candidate] }, analyst, {
      "POST /observables/:id/ioc": observable,
    });

    fireEvent.click(within(vetting()).getByRole("button", { name: "Confirm as an IOC" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm IOC" }));

    expect(await findToast("Confirmed as an IOC")).toBeInTheDocument();
    expect(api.called(`POST /observables/${candidate.observable_id}/ioc`)[0]?.body).toEqual({ action: "yes" });
    await expect.poll(() => api.called(`GET /ttp-reports/${inReview.id}`).length).toBeGreaterThan(1);
  });

  it("vets an IOC candidate while the rest of the zone is read-only", async () => {
    const api = await openZone({ ...withManagement, observables: [candidate] }, analyst, {
      "POST /observables/:id/ioc": observable,
    });
    expect(field("Intel cell assessment")).toBeDisabled();

    fireEvent.click(within(vetting()).getByRole("button", { name: "Confirm as an IOC" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm IOC" }));

    expect(await findToast("Confirmed as an IOC")).toBeInTheDocument();
    expect(api.called(`POST /observables/${candidate.observable_id}/ioc`)[0]?.body).toEqual({ action: "yes" });
  });

  it("opens an observable to show where else it is seen", async () => {
    const api = await openZone(inReview, lead, { "GET /observables/:id": { ...observable, id: ioc.observable_id } });

    fireEvent.click(within(vetting()).getByRole("button", { name: new RegExp(ioc.value) }));

    expect(await screen.findByRole("heading", { name: "Observable" })).toBeInTheDocument();
    expect(api.called(`GET /observables/${ioc.observable_id}`)).toHaveLength(1);
  });

  it("says when the report cites no observables", async () => {
    await openZone({ ...inReview, observables: [] });

    expect(within(vetting()).getByText("The report cites no observables.")).toBeInTheDocument();
  });
});

describe("Intel zone: comment to the team", () => {
  it("posts a comment anchored to the report and clears the box", async () => {
    const api = await openZone(inReview, analyst, { "POST /intel/ttp-reports/:id/comments": {} });

    fireEvent.change(commentBox(), { target: { value: "  Can you pull the proxy logs?  " } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Post" }));

    expect(await findToast(`Comment posted on ${inReview.key}`)).toBeInTheDocument();
    expect(api.called(`POST /intel/ttp-reports/${inReview.id}/comments`)[0]?.body).toEqual({
      body: "Can you pull the proxy logs?",
    });
    expect(commentBox()).toHaveValue("");
  });

  it("keeps the comment and says why when posting fails", async () => {
    await openZone(inReview, lead, {
      "POST /intel/ttp-reports/:id/comments": reply(409, { detail: "The board is closed" }),
    });

    fireEvent.change(commentBox(), { target: { value: "One more question" } });
    fireEvent.keyDown(commentBox(), { key: "Enter", ctrlKey: true });

    expect(await findToast("The board is closed")).toBeInTheDocument();
    expect(commentBox()).toHaveValue("One more question");
  });
});

describe("Intel zone: gaps", () => {
  const gapsSection = () => within(zone()).getByText("Gaps").closest("section")!;
  const stored = inReview.stored_gaps[0]!;
  const waived = (over: Partial<Gap>): Gap => ({ ...stored, waived: true, waiver_reason: "Not logged", ...over });

  it("says the template is satisfied when nothing is open or waived", async () => {
    await openZone({ ...inReview, gaps: [], stored_gaps: [] });

    expect(within(gapsSection()).getByText("The template is satisfied.")).toBeInTheDocument();
  });

  it("lists the open gaps, the blocking ones marked", async () => {
    const blocking = { ...inReview.gaps[0]!, blocking: true };
    await openZone({ ...inReview, gaps: [blocking, inReview.gaps[1]!], stored_gaps: [] });

    expect(within(gapsSection()).getByText(blocking.text).closest("li")).toHaveClass("blocking");
    expect(within(gapsSection()).getByText(inReview.gaps[1]!.text).closest("li")).not.toHaveClass("blocking");
    expect(within(gapsSection()).queryByText("The template is satisfied.")).not.toBeInTheDocument();
  });

  it.each([
    ["the team at submit", waived({ source: "rubric", waived_by_name: null }), "Waived by the team at submit"],
    [
      "the lead in the version check",
      waived({ source: "version", waived_by_name: null }),
      `Waived by the ${cell} lead in the version check`,
    ],
  ])("says a gap was waived by %s when the waiver has no name", async (_who, gap, line) => {
    await openZone({ ...inReview, gaps: [], stored_gaps: [gap] });

    expect(within(gapsSection()).getByText(line)).toBeInTheDocument();
    expect(within(gapsSection()).getByText("Not logged")).toBeInTheDocument();
  });
});

describe("Intel zone: edits belong to their report", () => {
  const other: TTPReport = {
    ...inReview,
    id: "ttp_other",
    key: "BLUE1-T99",
    title: "Another report",
    intel_assessment: "The other report's own assessment.",
    updated_at: "2026-10-02T08:00:00Z",
  };
  const ioc = inReview.observables[0]!;
  const seen = {
    ...observable,
    id: ioc.observable_id,
    ttp_reports: [{ id: other.id, key: other.key, title: other.title, status: "intel_review" }],
  };

  it("regression: unsaved edits on one report do not show, or save, on another report opened earlier", async () => {
    const api = mockApi(
      reviewRoutes(inReview, {
        "GET /ttp-reports/:id": (_c: unknown, p: Record<string, string>) => (p.id === other.id ? other : inReview),
        "GET /observables/:id": seen,
      }),
    );
    const { client } = renderPage(<TtpReview />, { me: lead, path: "/t/:id", url: `/t/${inReview.id}` });
    client.setQueryData(ik.ttp(other.id), other); // the analyst read it earlier in the session
    await screen.findByRole("complementary");
    fireEvent.change(field(`${cell} assessment`), { target: { value: "Edited on the first report, not saved." } });

    const vetting = within(zone())
      .getByText(/^IOC vetting/)
      .closest("section")!;
    fireEvent.click(within(vetting).getByRole("button", { name: new RegExp(ioc.value) }));
    fireEvent.click(await screen.findByRole("link", { name: other.title }));
    await waitFor(() => expect(screen.getByRole("banner")).toHaveTextContent(other.title));

    expect(field(`${cell} assessment`)).toHaveValue("The other report's own assessment.");
    expect(within(zone()).queryByText(/unsaved change/)).not.toBeInTheDocument();
    expect(api.called(patch(other))).toEqual([]);
  });

  it("regression: keeps what was typed while the zone was being saved", async () => {
    let release = (): void => undefined;
    const server = reportServer(inReview);
    const save = server["PATCH /intel/ttp-reports/:id"] as (call: ApiCall) => TTPReport;
    await openZone(inReview, lead, {
      ...server,
      "PATCH /intel/ttp-reports/:id": (call: ApiCall) =>
        new Promise((resolve) => (release = () => resolve(save(call)))),
    });
    fireEvent.change(field(`${cell} assessment`), { target: { value: "First part." } });
    fireEvent.click(within(zone()).getByRole("button", { name: "Save" }));
    fireEvent.change(field(`${cell} assessment`), { target: { value: "First part. And more." } });
    release();

    expect(await findToast("Intel zone saved")).toBeInTheDocument();
    expect(field(`${cell} assessment`)).toHaveValue("First part. And more.");
    expect(within(zone()).getByText("1 unsaved change")).toBeInTheDocument();
  });
});

describe("Intel zone: an actor the catalog no longer lists", () => {
  it("regression: shows the report's actor as no longer in the catalog, not as another actor", async () => {
    const merged: TTPReport = {
      ...inReview,
      threat_actor: { ...inReview.threat_actor!, id: "ta_merged_away", name: "MERGED AWAY" },
    };
    await openZone(merged, lead);

    const picker = screen.getByLabelText<HTMLSelectElement>("Final actor");
    await waitFor(() => expect(picker.selectedOptions[0]?.textContent).toBe("An actor no longer in the catalog"));
    expect(picker).toHaveValue("ta_merged_away");
  });
});
