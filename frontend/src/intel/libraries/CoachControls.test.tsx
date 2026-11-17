import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { latestToast, mockApi, renderPage, reply } from "../../test/render";
import { fmtTime } from "@shared/format";
import coachSample from "../../test/fixtures/api/intel-coach-controls.json";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import type { Me } from "@shared/types";
import { Libraries } from "../Libraries";
import type { CoachControlsData } from "./data";

const me = meIntelLead as unknown as Me;
const running = coachSample as CoachControlsData;
const paused: CoachControlsData = { ...running, paused: true };
const pending = () => new Promise<never>(() => undefined);
/** The demo's coach has not hit its guard; these hits are built in the API's shape. */
const hits: CoachControlsData["guard_hits"] = [
  {
    investigation_id: "inv_1",
    trigger: "hypothesis-change",
    mode: "training",
    status: "redacted",
    at: "2026-10-02T03:30:00Z",
    hits: [{ rule: "names_other_team", detail: "workspace name", match: "Blue team 2" }],
  },
  {
    investigation_id: "inv_2",
    trigger: "ttp-verify",
    mode: "operational",
    status: "blocked",
    at: "2026-10-02T03:40:00Z",
    hits: [{ rule: "verdict" }],
  },
];

/** Open the coach controls tab. */
async function openCoach(routes: Record<string, unknown>) {
  const api = mockApi({ "GET /ttp-templates": [], ...routes });
  renderPage(<Libraries />, { me, path: "/libraries" });
  fireEvent.click(await screen.findByRole("tab", { name: "Coach controls" }));
  return api;
}

describe("Coach controls", () => {
  it("shows Loading while the coach's state loads", async () => {
    await openCoach({ "GET /intel/coach-controls": pending });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error, and loads again on Try again", async () => {
    let fail = true;
    const api = await openCoach({
      "GET /intel/coach-controls": () => (fail ? reply(500, { detail: "Server error" }) : running),
    });
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the coach controls");

    fail = false;
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Running")).toBeInTheDocument();
    expect(api.called("GET /intel/coach-controls")).toHaveLength(2);
  });

  it("shows the coach running, its mode and model policy, and no guard hits", async () => {
    await openCoach({ "GET /intel/coach-controls": running });

    expect(await screen.findByText("Running")).toBeInTheDocument();
    expect(screen.getByText(running.mode)).toBeInTheDocument();
    expect(screen.getByText("off (question bank only)")).toBeInTheDocument();
    expect(screen.getByText("No guard hits recorded")).toBeInTheDocument();
  });

  it("shows another model policy as it is, and counts the coach's prompts by status", async () => {
    await openCoach({
      "GET /intel/coach-controls": { ...running, model_policy: "local", by_status: { sent: 12, held: 2 } },
    });

    expect(await screen.findByText("local")).toBeInTheDocument();
    expect(screen.getByText("sent: 12")).toBeInTheDocument();
    expect(screen.getByText("held: 2")).toBeInTheDocument();
  });

  it("pauses the coach for every workspace and reloads its state", async () => {
    const api = await openCoach({ "GET /intel/coach-controls": running, "POST /intel/coach-controls/pause": {} });

    fireEvent.click(await screen.findByRole("button", { name: "Pause coach" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Coach paused for every workspace"));
    expect(api.called("POST /intel/coach-controls/pause")[0]?.body).toEqual({ paused: true });
    await waitFor(() => expect(api.called("GET /intel/coach-controls")).toHaveLength(2));
  });

  it("pauses once: the button stays busy until the coach's new state has loaded (regression: a stale Pause could be sent again)", async () => {
    let loads = 0;
    const api = await openCoach({
      "GET /intel/coach-controls": () => (++loads === 1 ? running : pending()),
      "POST /intel/coach-controls/pause": {},
    });
    fireEvent.click(await screen.findByRole("button", { name: "Pause coach" }));
    await waitFor(() => expect(latestToast()).toHaveTextContent("Coach paused for every workspace"));

    fireEvent.click(screen.getByRole("button", { name: "Pause coach" }));

    expect(api.called("POST /intel/coach-controls/pause")).toHaveLength(1);
  });

  it("resumes a paused coach", async () => {
    const api = await openCoach({ "GET /intel/coach-controls": paused, "POST /intel/coach-controls/pause": {} });
    expect(await screen.findByText("Paused")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume coach" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Coach resumed"));
    expect(api.called("POST /intel/coach-controls/pause")[0]?.body).toEqual({ paused: false });
  });

  it("shows why pausing failed", async () => {
    await openCoach({
      "GET /intel/coach-controls": running,
      "POST /intel/coach-controls/pause": reply(403, { detail: "Only the Intel lead can pause the coach" }),
    });

    fireEvent.click(await screen.findByRole("button", { name: "Pause coach" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Only the Intel lead can pause the coach"));
    expect(screen.getByRole("button", { name: "Pause coach" })).toBeEnabled();
  });

  it("lists the output guard's hits with when, what triggered them and what matched", async () => {
    await openCoach({ "GET /intel/coach-controls": { ...running, guard_hits: hits } });

    const [first, second] = [
      (await screen.findByText(hits[0]!.trigger)).closest("tr")!,
      screen.getByText(hits[1]!.trigger).closest("tr")!,
    ];
    expect(first).toHaveTextContent(fmtTime(hits[0]!.at));
    expect(first).toHaveTextContent("names_other_team (workspace name) Blue team 2");
    expect(within(first).getByText("redacted")).toHaveClass("badge-warn");
    expect(second).toHaveTextContent("verdict");
    expect(within(second).getByText("blocked")).not.toHaveClass("badge-warn");
  });
});
