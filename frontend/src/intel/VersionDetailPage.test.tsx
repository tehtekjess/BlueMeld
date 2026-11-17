import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { failOnce, makeMe, mockApi, nth, renderPage, reply } from "../test/render";
import { VersionDetailPage } from "./VersionDetailPage";
import { analyst, findToast, never } from "./intelTestKit";
import version from "../test/fixtures/api/intel-version.json";
import accepted from "../test/fixtures/api/intel-version-accepted.json";
import replaySample from "../test/fixtures/api/intel-version-replay.json";
import boardCards from "../test/fixtures/api/investigation-cards.json";
import boardEvidence from "../test/fixtures/api/investigation-evidence.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import type { Me } from "@shared/types";

const me = meIntelLead as unknown as Me;

describe("Intel version page", () => {
  it("renders a pending version with its history and comments (regression: the page crashed)", async () => {
    mockApi({ "GET /versions/:id": version, "GET /teams": [] });
    renderPage(<VersionDetailPage />, { me, path: "/versions/:vid", url: `/versions/${version.id}` });

    expect(await screen.findByRole("heading", { name: new RegExp(version.title) })).toBeInTheDocument();
    expect(screen.queryByTestId("error-boundary")).not.toBeInTheDocument();
    const history = screen.getByText("History").parentElement!;
    for (const h of version.history) expect(within(history).getByText(`v${h.number}`)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`comments \\(${version.comments.length}\\)`))).toBeInTheDocument();
    expect(screen.queryByText("not the current version")).not.toBeInTheDocument();
  });

  it("shows Recall to the Intel lead on an accepted version", async () => {
    mockApi({ "GET /versions/:id": accepted, "GET /teams": [] });
    renderPage(<VersionDetailPage />, { me, path: "/versions/:vid", url: `/versions/${accepted.id}` });
    expect(await screen.findByRole("button", { name: "Recall" })).toBeInTheDocument();
  });

  it("hides Recall from an analyst", async () => {
    mockApi({ "GET /versions/:id": accepted, "GET /teams": [] });
    renderPage(<VersionDetailPage />, {
      me: { ...me, org_roles: ["intel"] },
      path: "/versions/:vid",
      url: `/versions/${accepted.id}`,
    });
    await screen.findByRole("heading", { name: new RegExp(accepted.title) });
    expect(screen.queryByRole("button", { name: "Recall" })).not.toBeInTheDocument();
  });

  it("says the version was not found when the API refuses it", async () => {
    mockApi({ "GET /versions/:id": reply(404, { detail: "Version not found" }), "GET /teams": [] });
    renderPage(<VersionDetailPage />, {
      me: makeMe({ org_roles: ["intel"] }),
      path: "/versions/:vid",
      url: "/versions/ver_x",
    });
    expect((await screen.findAllByText("Version not found")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("error-boundary")).not.toBeInTheDocument();
  });

  it("shows a load error, not 'Version not found', when the version fails for another reason", async () => {
    mockApi({ "GET /versions/:id": reply(500, { detail: "Database unavailable" }), "GET /teams": [] });
    renderPage(<VersionDetailPage />, { me, path: "/versions/:vid", url: `/versions/${accepted.id}` });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load this version");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByText("Version not found")).not.toBeInTheDocument();
  });

  it("loads the version again on Try again", async () => {
    const api = mockApi({ "GET /versions/:id": failOnce(accepted), "GET /teams": [] });
    renderPage(<VersionDetailPage />, { me, path: "/versions/:vid", url: `/versions/${accepted.id}` });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: new RegExp(accepted.title) })).toBeInTheDocument();
    expect(api.called(`GET /versions/${accepted.id}`)).toHaveLength(2);
  });
});

/** A version as the API sends it: a recorded sample, or a variant derived from one. */
interface VersionReply {
  id: string;
  title: string;
}

/** Open the version page on `v` for `who`; `routes` adds or replaces API routes. */
function open(v: VersionReply = version, who: Me = me, routes: Record<string, unknown> = {}) {
  const api = mockApi({ "GET /versions/:id": v, ...routes });
  renderPage(<VersionDetailPage />, { me: who, path: "/versions/:vid", url: `/versions/${v.id}` });
  return api;
}

const heading = (v: VersionReply) => screen.findByRole("heading", { name: new RegExp(v.title) });
/** The value beside a fact in the sidebar's "This version" list. */
const fact = (term: string) => screen.getByText(term, { selector: "dt" }).nextElementSibling as HTMLElement;

describe("Intel version page: loading and actions", () => {
  it("shows a spinner while the version loads", () => {
    open(version, me, { "GET /versions/:id": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("recalls the version with the lead's reason and reloads it", async () => {
    const api = open(accepted, me, { "POST /intel/versions/:id/recall": {} });
    await heading(accepted);

    fireEvent.click(screen.getByRole("button", { name: "Recall" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(new RegExp(`^${accepted.title}: the report goes back`))).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Recall version" })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "The share was misnamed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Recall version" }));

    expect(
      await findToast(`v${accepted.number} recalled; ${me.org.labels.management} has been notified`),
    ).toBeVisible();
    expect(api.called(`POST /intel/versions/${accepted.id}/recall`).map((c) => c.body)).toEqual([
      { reason: "The share was misnamed" },
    ]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await expect.poll(() => api.called(`GET /versions/${accepted.id}`).length).toBeGreaterThan(1);
  });

  it("keeps the recall dialog open when the recall is refused", async () => {
    open(accepted, me, { "POST /intel/versions/:id/recall": reply(409, { detail: "The version was superseded" }) });
    await heading(accepted);
    fireEvent.click(screen.getByRole("button", { name: "Recall" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "The share was misnamed" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "Recall version" }));

    expect(await findToast("The version was superseded")).toBeVisible();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox")).toHaveValue("The share was misnamed");
  });

  it("does not recall a version on a reason of spaces only", async () => {
    open(accepted);
    await heading(accepted);
    fireEvent.click(screen.getByRole("button", { name: "Recall" }));
    const dialog = screen.getByRole("dialog");

    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "   " } });

    expect(within(dialog).getByRole("button", { name: "Recall version" })).toBeDisabled();
  });

  it("replays the version as Management sees it, and closes the replay", async () => {
    const api = open(version, me, { "GET /versions/:id/replay": { ...replaySample, steps: [] } });
    await heading(version);

    fireEvent.click(screen.getByRole("button", { name: "Replay" }));

    const overlay = screen.getByRole("dialog", { name: `Replay: ${version.title} · v${version.number}` });
    expect(await within(overlay).findByText("No events to replay yet.")).toBeInTheDocument();
    expect(api.called(`GET /versions/${version.id}/replay`)).toHaveLength(1);
    fireEvent.click(within(overlay).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("links back to the versions list and to the live report", async () => {
    open();
    await heading(version);

    expect(screen.getByRole("link", { name: "Versions" })).toHaveAttribute("href", "/versions");
    expect(screen.getByRole("link", { name: "Open the live report" })).toHaveAttribute(
      "href",
      `/t/${version.ttp_report_id}`,
    );
  });

  it("shows a version marked above the reader's clearance: the Intel cell sees every marking", async () => {
    expect(analyst.user.tlp_clearance).toBe("AMBER");
    const redVersion = { ...version, tlp: "RED" };
    open(redVersion, analyst);

    expect(await heading(redVersion)).toBeInTheDocument();
    expect(screen.getByText("TLP:RED")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(within(screen.getByRole("dialog")).getByText(/TLP marking \(TLP:RED\)/)).toBeInTheDocument();
  });

  it("marks a version that is no longer the current one", async () => {
    const old = { ...accepted, is_current: false };
    open(old);

    await heading(old);

    expect(screen.getByText("not the current version")).toBeInTheDocument();
  });

  it.each([
    ["actor", version.snapshot.threat_actor.name],
    [
      "origin investigation",
      `#${version.snapshot.investigations[0]!.number} ${version.snapshot.investigations[0]!.title}`,
    ],
  ])("leaves for the %s's page from the report", async (_what, name) => {
    open();
    await heading(version);

    fireEvent.click(screen.getByRole("button", { name }));

    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });
});

describe("Intel version page: the sidebar", () => {
  it("says when and by whom Management accepted the version", async () => {
    open(accepted);
    await heading(accepted);

    expect(fact("Accepted")).toHaveTextContent(`by ${accepted.accepted_by_name}`);
    expect(fact("Change note")).toHaveTextContent(accepted.change_note);
    expect(fact("Report status")).toHaveTextContent(accepted.ttp_status);
  });

  it("shows Management's return feedback and its questions, numbered", async () => {
    const returned = {
      ...version,
      state: "returned",
      returned_at: version.created_at,
      return_feedback: "Name the file share",
      return_questions: ["Which share was archived?", "Who ran 7z?"],
    };
    open(returned);
    await heading(returned);

    const dd = fact("Returned");
    expect(dd).toHaveTextContent("Name the file share");
    expect(
      within(dd)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(returned.return_questions);
  });

  it("shows a return without feedback or questions", async () => {
    const returned = { ...version, state: "returned", returned_at: version.created_at };
    open(returned);
    await heading(returned);

    expect(within(fact("Returned")).queryByRole("list")).not.toBeInTheDocument();
  });

  it("shows why the version was recalled", async () => {
    const recalled = { ...accepted, state: "recalled", recalled_at: accepted.created_at, recall_reason: "Wrong actor" };
    open(recalled);
    await heading(recalled);

    expect(fact("Recalled")).toHaveTextContent(/: Wrong actor$/);
    expect(screen.queryByRole("button", { name: "Recall" })).not.toBeInTheDocument();
  });

  it("shows a dash for a missing change note and report status", async () => {
    const bare = { ...version, change_note: "", ttp_status: null };
    open(bare);
    await heading(bare);

    expect(fact("Change note")).toHaveTextContent("—");
    expect(fact("Report status")).toHaveTextContent("—");
    expect(screen.queryByText("Accepted", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("links the report's other versions and marks this one", async () => {
    const current = nth(version.history, 0);
    const v2 = {
      ...version,
      number: 2,
      history: [
        { ...current, number: 2 },
        { ...current, id: accepted.id, number: 1, state: "superseded" },
      ],
    };
    open(v2);
    await heading(v2);

    const history = screen.getByText("History").parentElement!;
    expect(within(history).getByRole("link", { name: "v1" })).toHaveAttribute("href", `/versions/${accepted.id}`);
    expect(within(history).queryByRole("link", { name: "v2" })).not.toBeInTheDocument();
    expect(within(history).getByText("superseded")).toBeInTheDocument();
  });

  it("lists Management's comments on the version", async () => {
    const note = boardCards.find((c) => c.kind === "note")!;
    const comment = {
      ...note,
      author_name: "Mara Okafor",
      author_role: "management",
      body: "Please say which share was taken.",
      chips: [],
    };
    const commented = { ...version, comments: [comment] };
    open(commented);
    await heading(commented);

    expect(screen.getByText(`${me.org.labels.management} comments (1)`)).toBeInTheDocument();
    expect(screen.getByText("Please say which share was taken.")).toBeInTheDocument();
    expect(screen.queryByText("No comments on this version.")).not.toBeInTheDocument();
  });

  it("says when there are no comments", async () => {
    open(version);
    await heading(version);

    expect(screen.getByText("No comments on this version.")).toBeInTheDocument();
  });
});

describe("Intel version page: the report as Management sees it", () => {
  it("says no evidence was released when none is management-visible", async () => {
    const withheld = nth(version.snapshot.evidence, 0);
    expect(withheld.management_visible).toBe(false);
    open(version);
    await heading(version);

    expect(screen.getByText("No evidence was released with this report.")).toBeInTheDocument();
    expect(screen.queryByText(withheld.caption)).not.toBeInTheDocument();
  });

  it("lists only released evidence that is not tombstoned, with a download", async () => {
    const released = boardEvidence.find((e) => e.management_visible)!;
    const tombstoned = { ...boardEvidence.filter((e) => e.management_visible)[1]!, tombstoned: true };
    const withheld = boardEvidence.find((e) => !e.management_visible)!;
    const v = { ...version, snapshot: { ...version.snapshot, evidence: [released, tombstoned, withheld] } };
    open(v);
    await heading(v);

    const item = screen.getByText(released.caption).closest("li")!;
    expect(within(item).getByRole("link", { name: "Download" })).toHaveAttribute(
      "href",
      `/v1/evidence/${released.id}/download`,
    );
    expect(screen.queryByText(tombstoned.caption)).not.toBeInTheDocument();
    expect(screen.queryByText(withheld.caption)).not.toBeInTheDocument();
    expect(screen.queryByText(released.text.slice(0, 20))).not.toBeInTheDocument(); // never the raw text
  });
});
