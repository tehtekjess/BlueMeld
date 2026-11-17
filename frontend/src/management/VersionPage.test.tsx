import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, renderPage, reply } from "../test/render";
import { VersionPage } from "./VersionPage";
import { me, recordedInvestigation, recordedVersion as version, toasts, withLabels } from "./managementTestKit";
import replay from "../test/fixtures/api/management-version-replay.json";
import type { Card, Me, Version, VersionDetail } from "@shared/types";

vi.mock("@shared/map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./managementTestKit")).FakeCanvas }));

const url = `/v/${version.id}`;
const inv = version.investigations[0]!;
// the version once Management accepted it: it can no longer be decided, only asked to update
const accepted: VersionDetail = {
  ...version,
  state: "accepted",
  can_decide: false,
  can_request_update: true,
  accepted_at: version.created_at,
  accepted_by_name: "Mara Okafor",
};
const comment: Card = recordedInvestigation.cards.find((c) => c.kind === "intel")!;

function open(v: VersionDetail, routes: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({ "GET /management/versions/:id": v, "GET /teams": [], ...routes });
  renderPage(<VersionPage />, { me: who, path: "/v/:id", url });
  return api;
}

describe("Management report version: the decision", () => {
  it("keeps the Accept dialog open with the server's reason when accepting fails (regression: it closed)", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, {
      "POST /management/versions/:id/accept": reply(409, { detail: "This version is not awaiting a decision" }),
    });
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Accept" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("This version is not awaiting a decision");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(api.called(`POST /management/versions/${version.id}/accept`)).toHaveLength(1);
  });

  it("accepts the version, says so, and closes the dialog", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, { "POST /management/versions/:id/accept": {} });
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(`Accept ${version.key}?`);
    expect(dialog).toHaveTextContent("The team and the Fusion cell are notified.");
    await user.click(within(dialog).getByRole("button", { name: "Accept" }));
    expect(await within(toasts()).findByText(`Accepted ${version.key} v${version.number}`)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(`POST /management/versions/${version.id}/accept`)).toHaveLength(1);
  });

  it("returns the version with the feedback and the non-empty questions", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, { "POST /management/versions/:id/return": {} });
    await user.click(await screen.findByRole("button", { name: "Return with feedback" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(`Return ${version.key} to the team`);
    expect(dialog).toHaveTextContent(`resubmit through the Fusion cell. The next forward creates version 2.`);
    await user.type(within(dialog).getByLabelText("Feedback"), "  Say which share was archived.  ");
    await user.type(within(dialog).getByLabelText("Question 1"), "How large was the archive?{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Return" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`POST /management/versions/${version.id}/return`)[0]?.body).toEqual({
      feedback: "Say which share was archived.",
      questions: ["How large was the archive?"],
    });
    expect(within(toasts()).getByText("Returned to the team with your feedback")).toBeInTheDocument();
  });

  it("will not return a version without feedback or a question", async () => {
    const user = userEvent.setup({ delay: null });
    open(version);
    await user.click(await screen.findByRole("button", { name: "Return with feedback" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Feedback"), "   ");
    await user.type(within(dialog).getByLabelText("Question 1"), "  ");
    expect(within(dialog).getByRole("button", { name: "Return" })).toBeDisabled();
  });

  it("keeps the Return dialog open and says why when the server refuses", async () => {
    const user = userEvent.setup({ delay: null });
    open(version, {
      "POST /management/versions/:id/return": reply(409, { detail: "This version is not awaiting a decision" }),
    });
    await user.click(await screen.findByRole("button", { name: "Return with feedback" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Feedback"), "More detail, please");
    await user.click(within(dialog).getByRole("button", { name: "Return" }));
    expect(await within(toasts()).findByText("This version is not awaiting a decision")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent(`Return ${version.key} to the team`);
    expect(within(dialog).getByLabelText("Feedback")).toHaveValue("More detail, please");
  });

  it("asks for an update on an accepted version, which stays accepted", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(accepted, { "POST /management/versions/:id/request-update": {} });
    expect(await screen.findByText("Accepted", { selector: ".mg-decide-title" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Request an update" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Version 1 stays accepted and readable.");
    await user.type(within(dialog).getByLabelText("Question 1"), "Was anything else archived?");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`POST /management/versions/${version.id}/request-update`)[0]?.body).toEqual({
      feedback: "",
      questions: ["Was anything else archived?"],
    });
    expect(within(toasts()).getByText("Sent back to the team for more information")).toBeInTheDocument();
  });

  it("keeps the Request an update dialog open, with what was written, when the server refuses", async () => {
    const user = userEvent.setup({ delay: null });
    open(accepted, {
      "POST /management/versions/:id/request-update": reply(409, {
        detail: "A newer version exists; request the update on that one",
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Request an update" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Feedback"), "Name the second host");

    await user.click(within(dialog).getByRole("button", { name: "Send request" }));

    expect(
      await within(toasts()).findByText("A newer version exists; request the update on that one"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Request an update");
    expect(within(dialog).getByLabelText("Feedback")).toHaveValue("Name the second host");
  });

  it.each([
    {
      case: "a pending version Management can no longer decide",
      v: { ...version, can_decide: false },
      text: "This version is no longer awaiting a decision.",
    },
    {
      case: "the current, returned version",
      v: { ...version, state: "returned" as const, can_decide: false },
      text: "This version is returned.",
    },
    {
      case: "an older version",
      v: { ...version, state: "returned" as const, can_decide: false, is_current: false },
      text: "A newer version of this report exists; decide on that one.",
    },
  ])("says why there is nothing to decide on $case", async ({ v, text }) => {
    open(v);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request an update" })).not.toBeInTheDocument();
  });
});

describe("Management report version: acknowledging and exporting", () => {
  it("acknowledges the version", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, { "POST /management/versions/:id/acknowledge": {} });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    expect(await within(toasts()).findByText("Acknowledged")).toBeInTheDocument();
    expect(api.called(`POST /management/versions/${version.id}/acknowledge`)[0]?.body).toEqual({});
  });

  it("shows a failed acknowledgement and keeps the button", async () => {
    const user = userEvent.setup({ delay: null });
    open(version, { "POST /management/versions/:id/acknowledge": reply(500, { detail: "Database unavailable" }) });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    expect(await within(toasts()).findByText("Database unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Acknowledge" })).toBeEnabled();
  });

  it("shows an acknowledged version as acknowledged, without the button", async () => {
    open({ ...version, acknowledged: true });
    expect(await screen.findByText("Acknowledged")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Acknowledge" })).not.toBeInTheDocument();
  });

  it("exports in the chosen format and says the TLP is stamped on it", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, { "GET /versions/:id/export": "%PDF-1.7" });
    await user.click(await screen.findByRole("button", { name: /Export/ }));
    expect(screen.getByText(`TLP:${version.tlp} is stamped on every export`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Word document/ }));
    await waitFor(() => expect(api.called(`GET /versions/${version.id}/export`)).toHaveLength(1));
    expect(api.called(`GET /versions/${version.id}/export`)[0]?.query.get("format")).toBe("docx");
    expect(screen.queryByText(/is stamped on every export/)).not.toBeInTheDocument();
  });

  it("keeps Export busy until the download arrives, so the same export can't be asked for twice (regression: double export)", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, { "GET /versions/:id/export": () => new Promise(() => undefined) });
    await user.click(await screen.findByRole("button", { name: /Export/ }));
    await user.click(screen.getByRole("button", { name: /PDF report/ }));

    await user.click(screen.getByRole("button", { name: /Export/ }));

    expect(screen.getByRole("button", { name: /Export/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /PDF report/ })).not.toBeInTheDocument();
    expect(api.called(`GET /versions/${version.id}/export`)).toHaveLength(1);
  });

  it("says why an export failed", async () => {
    const user = userEvent.setup({ delay: null });
    open(version, { "GET /versions/:id/export": reply(403, { detail: "Above your TLP clearance" }) });
    await user.click(await screen.findByRole("button", { name: /Export/ }));
    await user.click(screen.getByRole("button", { name: /PDF report/ }));
    expect(await within(toasts()).findByText("Above your TLP clearance")).toBeInTheDocument();
  });
});

describe("Management report version: what the page says", () => {
  it("shows the team, key, title, summary, who forwarded it, and where to go deeper", async () => {
    open(version);
    expect(await screen.findByRole("heading", { name: "Archive via Utility on FS-01" })).toBeInTheDocument();
    const summary = screen.getByText("What happened").closest("section")!;
    expect(summary).toHaveTextContent(version.management_text);
    expect(screen.getByText(/Forwarded by Ian Walsh/)).toHaveTextContent(version.change_note);
    expect(screen.getByText("Awaiting decision")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Live investigation/ })).toHaveAttribute(
      "href",
      `/i/${inv.id}?v=${version.id}`,
    );
    expect(screen.getByRole("link", { name: /Everything reported about this actor/ })).toHaveAttribute(
      "href",
      `/actors/${version.threat_actor!.id}`,
    );
    expect(screen.getByText(/1 event on the team's network map/)).toBeInTheDocument();
    expect(screen.queryByText("Version history")).not.toBeInTheDocument();
  });

  it("names the organization's cell and Management when the names of the people are missing", async () => {
    open(
      { ...accepted, created_by_name: null, accepted_by_name: null },
      {},
      withLabels({ intel_cell: "CTIA cell", management: "Exercise control" }),
    );
    expect(await screen.findByText(/Forwarded by the CTIA cell/)).toHaveTextContent("accepted by Exercise control");
  });

  it("says when a newer version exists and when no summary was written", async () => {
    open({ ...accepted, is_current: false, management_text: "", event_count: 3 });
    expect(await screen.findByText(/a newer version exists/)).toBeInTheDocument();
    expect(screen.getByText("No summary was written for this version.")).toBeInTheDocument();
    expect(screen.getByText(/3 events on the team's network map/)).toBeInTheDocument();
  });

  it("shows the feedback and questions of a returned version", async () => {
    open({
      ...version,
      state: "returned",
      can_decide: false,
      returned_at: version.created_at,
      return_feedback: "Say which share was archived.",
      return_questions: ["How large was the archive?", "Which account ran 7-Zip?"],
    });
    expect(await screen.findByText("Returned to the team")).toBeInTheDocument();
    expect(screen.getByText("Say which share was archived.")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      expect.arrayContaining(["How large was the archive?", "Which account ran 7-Zip?"]),
    );
  });

  it("says more information was requested on an accepted version", async () => {
    open({ ...accepted, returned_at: version.created_at, return_feedback: null, return_questions: [] });
    expect(await screen.findByText("More information was requested")).toBeInTheDocument();
  });

  it("says the Intel cell recalled the version, and why", async () => {
    open({ ...version, state: "recalled", can_decide: false, recall_reason: "Wrong host in the report" });
    expect(await screen.findByText("Recalled by the Fusion cell for correction.")).toBeInTheDocument();
    expect(screen.getByText("Wrong host in the report")).toBeInTheDocument();
  });

  it.each([
    {
      state: "pending" as const,
      text: "Accepting it moves the report to the new actor; returning it keeps the earlier version where it was.",
    },
    { state: "accepted" as const, text: "The earlier version stays in the history below." },
  ])("explains a report moved to another actor while $state", async ({ state, text }) => {
    open({
      ...version,
      state,
      reattributed_from: { id: "ta_from", name: "Unattributed", is_default: false },
      change_note: "Re-attributed from Unattributed: the lure matches INVOICE SPIDER",
    });
    expect(
      await screen.findByText(`The Fusion cell moved this report from Unattributed to ${version.threat_actor!.name}.`),
    ).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText("Why: the lure matches INVOICE SPIDER")).toBeInTheDocument();
  });

  it("lists every version of the report, with what happened to each", async () => {
    const first = version.history[0]!;
    const older: Version[] = [
      { ...first, id: `${first.id}_1`, number: 1, state: "recalled", recall_reason: "Wrong host" },
      {
        ...first,
        id: `${first.id}_2`,
        number: 2,
        state: "accepted",
        accepted_at: first.created_at,
        returned_at: first.created_at,
      },
      { ...first, id: `${first.id}_3`, number: 3, state: "returned", returned_at: first.created_at, change_note: "" },
    ];
    open({ ...version, number: 4, history: [...older, { ...first, number: 4 }] });
    const history = (await screen.findByRole("heading", { name: "Version history" })).closest<HTMLElement>(".panel")!;
    const links = within(history).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([...older.map((v) => `/v/${v.id}`), `/v/${version.id}`]);
    expect(links[0]).toHaveTextContent("Recalled: Wrong host");
    expect(links[1]).toHaveTextContent(/Accepted .*More information requested/);
    expect(links[2]).toHaveTextContent(/Returned/);
    expect(links[3]?.closest("li")).toHaveClass("current");
  });
});

describe("Management report version: comments", () => {
  it("posts a comment about this report to the team's board", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, { "POST /management/investigations/:id/comments": {} });
    expect(await screen.findByText(/No comments on this report yet/)).toBeInTheDocument();
    const box = screen.getByRole("textbox", { name: "Comment" });
    expect(box).toHaveAttribute("placeholder", `A question or comment for the team about ${version.key}`);
    expect(screen.getByRole("button", { name: /Post comment/ })).toBeDisabled();
    await user.type(box, "  Was the archive recovered?  ");
    await user.click(screen.getByRole("button", { name: /Post comment/ }));
    expect(await within(toasts()).findByText("Comment posted; the team sees it on their board")).toBeInTheDocument();
    expect(api.called(`POST /management/investigations/${inv.id}/comments`)[0]?.body).toEqual({
      body: "Was the archive recovered?",
      version_id: version.id,
    });
    expect(box).toHaveValue("");
  });

  it("posts with Ctrl+Enter", async () => {
    const api = open(version, { "POST /management/investigations/:id/comments": {} });
    const box = await screen.findByRole("textbox", { name: "Comment" });
    fireEvent.change(box, { target: { value: "Thanks" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(api.called(`POST /management/investigations/${inv.id}/comments`)).toHaveLength(1));
  });

  it("posts one comment when Ctrl+Enter is pressed twice (regression: the key didn't wait for the post)", async () => {
    const api = open(version, { "POST /management/investigations/:id/comments": () => new Promise(() => undefined) });
    const box = await screen.findByRole("textbox", { name: "Comment" });
    fireEvent.change(box, { target: { value: "Thanks" } });

    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });

    expect(api.called(`POST /management/investigations/${inv.id}/comments`)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Post comment/ })).toBeDisabled();
  });

  it("keeps the comment when posting fails", async () => {
    const user = userEvent.setup({ delay: null });
    open(version, {
      "POST /management/investigations/:id/comments": reply(409, { detail: "The investigation is closed" }),
    });
    const box = await screen.findByRole("textbox", { name: "Comment" });
    await user.type(box, "Was the archive recovered?");
    await user.click(screen.getByRole("button", { name: /Post comment/ }));
    expect(await within(toasts()).findByText("The investigation is closed")).toBeInTheDocument();
    expect(box).toHaveValue("Was the archive recovered?");
  });

  it("shows the comments already on the report", async () => {
    open({ ...version, comments: [comment] });
    expect(await screen.findByText(/Two checks/)).toBeInTheDocument();
    expect(screen.queryByText(/No comments on this report yet/)).not.toBeInTheDocument();
  });

  it("opens comments only once an investigation behind the report is shared", async () => {
    open({ ...version, investigations: [] });
    expect(
      await screen.findByText("Comments open once the investigation behind this report is shared with you."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Comment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suggest a change" })).not.toBeInTheDocument();
  });
});

describe("Management report version: replay", () => {
  it("plays the version on the team's map and closes", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, { "GET /management/versions/:id/replay": replay });
    await user.click(await screen.findByRole("button", { name: /Replay in context/ }));
    const overlay = screen.getByRole("dialog", { name: "Replay" });
    expect(await within(overlay).findByText(`${version.key} ${version.technique!.name}`)).toBeInTheDocument();
    expect(within(overlay).getByText(`${version.workspace_name} · version ${version.number}`)).toBeInTheDocument();
    expect(api.called(`GET /management/versions/${version.id}/replay`)).toHaveLength(1);
    await user.click(within(overlay).getByRole("button", { name: "Close replay" }));
    expect(screen.queryByRole("dialog", { name: "Replay" })).not.toBeInTheDocument();
  });

  it("says the replay could not load, and closes", async () => {
    const user = userEvent.setup({ delay: null });
    open(version, { "GET /management/versions/:id/replay": reply(500, { detail: "Internal Server Error" }) });
    await user.click(await screen.findByRole("button", { name: /Replay in context/ }));
    const overlay = screen.getByRole("dialog", { name: "Replay" });
    const error = await within(overlay).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the replay");
    expect(error).toHaveTextContent("Internal Server Error");
    await user.click(within(overlay).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Replay" })).not.toBeInTheDocument();
  });

  it("loads the replay again on Try again", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(version, { "GET /management/versions/:id/replay": failOnce(replay) });
    await user.click(await screen.findByRole("button", { name: /Replay in context/ }));
    const overlay = screen.getByRole("dialog", { name: "Replay" });
    const error = await within(overlay).findByTestId("load-error");

    await user.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(overlay).findByText(`${version.key} ${version.technique!.name}`)).toBeInTheDocument();
    expect(api.called(`GET /management/versions/${version.id}/replay`)).toHaveLength(2);
  });
});

describe("Management report version: pivots in the report", () => {
  const evidence = recordedInvestigation.evidence[0]!;

  it("opens the threat actor from the header", async () => {
    const user = userEvent.setup({ delay: null });
    open(version);
    const badges = await screen.findAllByRole("button", { name: new RegExp(version.threat_actor!.name) });
    await user.click(badges[0]!);
    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("opens the threat actor from the report", async () => {
    const user = userEvent.setup({ delay: null });
    open(version);
    const badges = await screen.findAllByRole("button", { name: new RegExp(version.threat_actor!.name) });
    await user.click(badges.at(-1)!);
    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("opens an investigation the report relies on when it is shared with Management", async () => {
    const user = userEvent.setup({ delay: null });
    open(version);
    await user.click(await screen.findByRole("button", { name: `#${inv.number} ${inv.title}` }));
    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("stays on the report for an investigation that is not shared", async () => {
    const user = userEvent.setup({ delay: null });
    open({ ...version, investigations: [] });
    const button = await screen.findByRole("button", { name: `#${inv.number} ${inv.title}` });
    await user.click(button);
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });

  it("links released evidence for download and lists withdrawn evidence without a link", async () => {
    const released = { ...evidence, management_visible: true, tombstoned: false };
    const withdrawn = { ...evidence, id: `${evidence.id}_t`, caption: "Withdrawn capture", tombstoned: true };
    open({ ...version, snapshot: { ...version.snapshot, evidence: [released, withdrawn] } });
    const items = await screen.findAllByRole("listitem");
    const releasedItem = items.find((li) => li.textContent.includes(evidence.caption))!;
    expect(within(releasedItem).getByRole("link", { name: "Download" })).toHaveAttribute(
      "href",
      `/v1/evidence/${evidence.id}/download`,
    );
    const withdrawnItem = items.find((li) => li.textContent.includes("Withdrawn capture"))!;
    expect(within(withdrawnItem).queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("Management report version: unavailable", () => {
  it("says the report is not available when the server refuses it", async () => {
    mockApi({ "GET /management/versions/:id": reply(404, { detail: "Version not found" }), "GET /teams": [] });
    renderPage(<VersionPage />, { me, path: "/v/:id", url });
    expect(await screen.findByText("This report is not available")).toBeInTheDocument();
  });

  it("shows a load error, not 'not available', when the report fails to load", async () => {
    mockApi({ "GET /management/versions/:id": reply(500, { detail: "Internal Server Error" }), "GET /teams": [] });
    renderPage(<VersionPage />, { me, path: "/v/:id", url });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load this report");
    expect(screen.queryByText("This report is not available")).not.toBeInTheDocument();
  });

  it("loads the report again on Try again", async () => {
    const user = userEvent.setup({ delay: null });
    const api = mockApi({
      "GET /management/versions/:id": reply(500, { detail: "Internal Server Error" }),
      "GET /teams": [],
    });
    renderPage(<VersionPage />, { me, path: "/v/:id", url });
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called(`GET /management/versions/${version.id}`)).toHaveLength(2));
  });

  it("shows a spinner while the report loads", () => {
    open(version);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});

describe("Management report version: refreshes", () => {
  it("regression: a failed refresh keeps the report on screen, and the return being written", async () => {
    let fail = false;
    mockApi({
      "GET /management/versions/:id": () => (fail ? reply(502, { detail: "Bad gateway" }) : version),
      "GET /teams": [],
    });
    const { client } = renderPage(<VersionPage />, { me, path: "/v/:id", url });
    fireEvent.click(await screen.findByRole("button", { name: "Return with feedback" }));
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Feedback"), {
      target: { value: "Which host first?" },
    });
    fail = true;

    await client.invalidateQueries({ queryKey: ["mgmt"] });

    expect(screen.queryByText("Could not load this report")).not.toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByLabelText("Feedback")).toHaveValue("Which host first?");
  });

  it("says the report is not available when a refresh finds it gone (superseded or above clearance)", async () => {
    let gone = false;
    mockApi({
      "GET /management/versions/:id": () => (gone ? reply(404, { detail: "Version not found" }) : version),
      "GET /teams": [],
    });
    const { client } = renderPage(<VersionPage />, { me, path: "/v/:id", url });
    await screen.findByRole("button", { name: "Return with feedback" });
    gone = true;

    await client.invalidateQueries({ queryKey: ["mgmt"] });

    expect(await screen.findByText("This report is not available")).toBeInTheDocument();
  });
});
