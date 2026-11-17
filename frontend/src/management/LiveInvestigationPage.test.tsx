import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emitLive, mockApi, renderPage, reply } from "../test/render";
import { LiveInvestigationPage } from "./LiveInvestigationPage";
import { me, recordedInvestigation as live, recordedVersion as version, toasts, withLabels } from "./managementTestKit";
import type { ManagementInvestigation, Me } from "@shared/types";

const inv = live.investigation;
const reached = live.ttp_reports.filter((r) => r.version_id);
const inProgress = live.ttp_reports.find((r) => !r.version_id)!;
const vetted = live.observables.filter((o) => o.vetted);
const working = live.observables.filter((o) => !o.vetted);
const released = live.evidence.find((e) => e.released)!;
const withheld = live.evidence.find((e) => !e.released)!;
// the investigation without the team's board stream, for tests about the rest of the page
const quiet: ManagementInvestigation = { ...live, cards: [] };
const empty: ManagementInvestigation = {
  ...live,
  investigation: { ...inv, management_summary: "", assessment: "" },
  ttp_reports: [],
  cards: [],
  events: [],
  observables: [],
  evidence: [],
};

function open(
  data: ManagementInvestigation = live,
  url = `/i/${inv.id}`,
  routes: Record<string, unknown> = {},
  who: Me = me,
) {
  const api = mockApi({
    "GET /management/investigations/:id": data,
    "GET /management/versions/:id": version,
    "POST /management/investigations/:id/comments": {},
    "GET /teams": [],
    ...routes,
  });
  renderPage(<LiveInvestigationPage />, { me: who, path: "/i/:id", url });
  return api;
}

describe("Management live investigation: the page", () => {
  it("shows the investigation, the team's summary and assessment, read-only", async () => {
    open();
    expect(await screen.findByRole("heading", { name: inv.title })).toBeInTheDocument();
    expect(screen.getByText(/live, read-only/)).toBeInTheDocument();
    expect(screen.getByText(`investigation #${inv.number}`, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(inv.management_summary)).toBeInTheDocument();
    expect(screen.getByText(inv.assessment, { exact: false })).toHaveTextContent(
      `(${inv.assessment_confidence} confidence)`,
    );
    expect(screen.getByText(/reviewed by the Fusion cell; items marked/)).toHaveTextContent(
      /are in none you have received/,
    );
  });

  it("reloads when the team's board changes", async () => {
    const api = open();
    await screen.findByRole("heading", { name: inv.title });
    const loads = api.called(`GET /management/investigations/${inv.id}`).length;

    await waitFor(() => emitLive(`inv:${inv.id}`, "card"));

    await waitFor(() => expect(api.called(`GET /management/investigations/${inv.id}`).length).toBeGreaterThan(loads));
  });

  it.each([
    { state: "closed" as const, says: /The board is closed, so it takes no more comments/ },
    { state: "merged" as const, says: /This board was merged into another, which takes the comments/ },
  ])("offers no comment box on a $state board", async ({ state, says }) => {
    const board = { ...inv, raw_status: state, merged_into_id: state === "merged" ? "inv_survivor" : null };
    open({ ...quiet, investigation: board });

    expect(await screen.findByText(says)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Suggest a change to a report/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    if (state === "merged")
      expect(screen.getByRole("link", { name: "open it" })).toHaveAttribute("href", "/i/inv_survivor");
  });

  it("says a board Management reads live was not found, rather than waiting for a report", async () => {
    open(
      quiet,
      `/i/${inv.id}`,
      { "GET /management/investigations/:id": reply(404, { detail: "Not found" }) },
      {
        ...me,
        org: { ...me.org, management_view: "live" },
      },
    );

    expect(await screen.findByText("It was not found: it may have been removed.")).toBeInTheDocument();
  });

  it("names the organization's Intel cell in the introduction", async () => {
    open(quiet, `/i/${inv.id}`, {}, withLabels({ intel_cell: "CTIA cell" }));
    expect(await screen.findByText(/reviewed by the CTIA cell/)).toBeInTheDocument();
  });

  it("lists the reports, linking the ones that reached Management", async () => {
    open();
    const panel = (
      await screen.findByRole("heading", { name: "Reports from this investigation" })
    ).closest<HTMLElement>(".panel")!;
    expect(
      within(panel)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(reached.map((r) => `/v/${r.version_id}`));
    expect(within(panel).getAllByText("Accepted")).toHaveLength(reached.filter((r) => r.status === "accepted").length);
    expect(within(panel).getByText("Awaiting your decision")).toBeInTheDocument();
    expect(within(panel).getByText(inProgress.key).closest("a")).toBeNull();
    expect(within(panel).getByText("Being worked on")).toBeInTheDocument();
  });

  it("goes back to the report it was opened from, or to the reports", async () => {
    const first = open(quiet, `/i/${inv.id}?v=${version.id}`);
    expect(await screen.findByRole("link", { name: /Back to the report/ })).toHaveAttribute("href", `/v/${version.id}`);
    expect(first.unmatched).toEqual([]);
  });

  it("goes back to the report list when not opened from a report", async () => {
    open(quiet);
    await screen.findByRole("heading", { name: inv.title });
    expect(screen.getByRole("link", { name: /^Reports$/ })).toHaveAttribute("href", "/versions");
  });

  it("shows an investigation without reports, summary, or anything on the board", async () => {
    open(empty);
    expect(await screen.findByText("No reports yet.")).toBeInTheDocument();
    expect(screen.queryByText("The team's summary")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suggest a change to a report" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "About which report" })).not.toBeInTheDocument();
    expect(screen.getByText("Nothing on the board yet")).toBeInTheDocument();
  });

  it.each([
    { name: /Timeline/, text: "No timeline events yet" },
    { name: /Indicators and details/, text: "No indicators or details recorded yet" },
    { name: /Evidence/, text: "No evidence uploaded yet" },
  ])("says when the $name tab is empty", async ({ name, text }) => {
    const user = userEvent.setup({ delay: null });
    open(empty);
    await user.click(await screen.findByRole("tab", { name }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("says the investigation is not available on 404", async () => {
    open(live, `/i/${inv.id}`, {
      "GET /management/investigations/:id": reply(404, { detail: "Investigation not found" }),
    });
    expect(await screen.findByText("This investigation is not available")).toBeInTheDocument();
  });

  it("shows a spinner while the investigation loads", () => {
    open();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});

describe("Management live investigation: talking to the team", () => {
  it("comments about the report it was opened from", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(quiet, `/i/${inv.id}?v=${version.id}`);
    expect(await screen.findByRole("combobox", { name: "About which report" })).toHaveValue(version.id);
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "Is FS-01 isolated?");
    await user.click(screen.getByRole("button", { name: /Post comment/ }));
    expect(await within(toasts()).findByText("Comment posted; the team sees it on their board")).toBeInTheDocument();
    expect(api.called(`POST /management/investigations/${inv.id}/comments`)[0]?.body).toEqual({
      body: "Is FS-01 isolated?",
      version_id: version.id,
    });
  });

  it("comments on the investigation in general", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(quiet);
    const about = await screen.findByRole("combobox", { name: "About which report" });
    expect([...(about as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      "About the investigation in general",
      ...reached.map((r) => `About ${r.key} (${r.attack_id})`),
    ]);
    await user.selectOptions(about, reached[0]!.version_id!);
    await user.selectOptions(about, "");
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "Good work");
    await user.click(screen.getByRole("button", { name: /Post comment/ }));
    await waitFor(() => expect(api.called(`POST /management/investigations/${inv.id}/comments`)).toHaveLength(1));
    expect(api.called(`POST /management/investigations/${inv.id}/comments`)[0]?.body).toEqual({ body: "Good work" });
  });

  it("opens a suggestion about the report it came from", async () => {
    const user = userEvent.setup({ delay: null });
    open(quiet, `/i/${inv.id}?v=${version.id}`);
    await user.click(await screen.findByRole("button", { name: "Suggest a change to a report" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Suggest a change to a report")).toBeInTheDocument();
    expect(await within(dialog).findByLabelText("Report")).toHaveValue(version.id);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Management live investigation: the tabs", () => {
  it("shows the whole board, or only the comments and suggestions", async () => {
    const user = userEvent.setup({ delay: null });
    open();
    expect(await screen.findByRole("tab", { name: /Activity/ })).toHaveTextContent(String(live.cards.length));
    await user.click(screen.getByRole("tab", { name: "Comments and suggestions" }));
    expect(screen.getByText(/Two checks/)).toBeInTheDocument();
    expect(screen.queryByText(/IDS alert on WKS-FIN-07/)).not.toBeInTheDocument();
  });

  it("regression KD-58: opens a released image and links a released file from their cards", async () => {
    const note = live.cards.find((c) => c.kind === "note")!;
    const shot = { ...released, id: "ev_shot", kind: "image" as const, mime: "image/png", caption: "Screenshot" };
    const memo = { ...released, id: "ev_memo", kind: "file" as const, filename: "memo.pdf", caption: "Memo" };
    open({
      ...live,
      cards: [
        { ...note, id: "crd_shot", kind: "image", body: "The lure", evidence: shot },
        { ...note, id: "crd_memo", kind: "file", body: "The memo", evidence: memo },
      ],
    });
    expect(await screen.findByRole("img", { name: "Screenshot" })).toHaveAttribute(
      "src",
      "/v1/evidence/ev_shot/download?inline=true",
    );
    expect(screen.getByRole("link", { name: /memo\.pdf/ })).toHaveAttribute("href", "/v1/evidence/ev_memo/download");
  });

  it("shows a card that is text evidence without its text, saying where released evidence is", async () => {
    const excerpt = live.cards.find((c) => c.kind === "excerpt")!;
    const note = live.cards.find((c) => c.kind === "note")!;
    open({ ...live, cards: [{ ...excerpt, body: "", chips: [], text_withheld: true }, note] });
    const withheld = await screen.findByText(
      "Evidence text is not shown here; released evidence is on the Evidence tab.",
    );
    expect(withheld.closest("article")).toHaveAttribute("data-card-id", excerpt.id);
    expect(screen.getAllByText(/Evidence text is not shown here/)).toHaveLength(1);
  });

  it("lists the team's checks, with what came of each and where it looked", async () => {
    const user = userEvent.setup({ delay: null });
    const checks = live.cards.filter((c) => c.kind === "check");
    open();
    const tab = await screen.findByRole("tab", { name: /Checks/ });
    expect(tab).toHaveTextContent(String(checks.length));

    await user.click(tab);

    const rows = within(screen.getByRole("list", { name: "Checks" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^Nothing found.*stage-two download.*Splunk · proxy logs · 2026-09-14 13:58Z to/),
      expect.stringMatching(/^Couldn't check: no telemetry.*payroll servers.*CrowdStrike · EDR telemetry/),
    ]);
  });

  it("counts the team's checks on their tab", async () => {
    const checks = live.cards.filter((c) => c.kind === "check");
    open({ ...live, cards: [...live.cards, { ...checks[0]!, id: "crd_another_check" }] });

    expect(await screen.findByRole("tab", { name: /Checks/ })).toHaveTextContent(`Checks${checks.length + 1}`);
  });

  it("counts no checks on a board without any", async () => {
    open(quiet);

    expect(await screen.findByRole("tab", { name: /Checks/ })).toHaveTextContent("Checks0");
  });

  it("says when the team has logged no check", async () => {
    const user = userEvent.setup({ delay: null });
    open(quiet);
    await user.click(await screen.findByRole("tab", { name: /Checks/ }));
    expect(screen.getByText("No checks logged yet")).toBeInTheDocument();
  });

  it("says when there are no comments yet", async () => {
    const user = userEvent.setup({ delay: null });
    open({ ...live, cards: live.cards.filter((c) => c.kind === "note") });
    await user.click(await screen.findByRole("tab", { name: "Comments and suggestions" }));
    expect(screen.getByText("No comments yet")).toBeInTheDocument();
  });

  it("shows the timeline, marking the events still being worked on", async () => {
    const user = userEvent.setup({ delay: null });
    open(quiet);
    await user.click(await screen.findByRole("tab", { name: /Timeline/ }));
    const items = screen.getAllByRole("listitem").filter((li) => li.classList.contains("panel"));
    expect(items).toHaveLength(live.events.length);
    expect(items.filter((li) => li.classList.contains("working"))).toHaveLength(
      live.events.filter((e) => !e.vetted).length,
    );
  });

  it.each([
    { filter: "Vetted", count: vetted.length },
    { filter: "Working", count: working.length },
    { filter: "All", count: live.observables.length },
  ])("filters the details to $filter ones", async ({ filter, count }) => {
    const user = userEvent.setup({ delay: null });
    open(quiet);
    await user.click(await screen.findByRole("tab", { name: /Indicators and details/ }));
    await user.click(screen.getByRole("tab", { name: filter }));
    expect(screen.getAllByRole("row")).toHaveLength(count);
  });

  it("suggests a change about one detail, with that detail chosen", async () => {
    const user = userEvent.setup({ delay: null });
    open(quiet);
    await user.click(await screen.findByRole("tab", { name: /Indicators and details/ }));
    await user.click(screen.getByRole("tab", { name: "Working" }));
    const row = screen.getByText(working[0]!.value).closest("tr")!;
    expect(within(row).getByText("working")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Suggest" }));
    expect(await screen.findByLabelText("Detail from the investigation")).toHaveValue(working[0]!.id);
  });

  it("offers no suggestions about details before a report reached Management", async () => {
    const user = userEvent.setup({ delay: null });
    open({ ...quiet, ttp_reports: [] });
    await user.click(await screen.findByRole("tab", { name: /Indicators and details/ }));
    expect(screen.getAllByRole("row")).toHaveLength(live.observables.length);
    expect(screen.queryByRole("button", { name: "Suggest" })).not.toBeInTheDocument();
  });

  it("lets Management download only the evidence the Intel lead released", async () => {
    const user = userEvent.setup({ delay: null });
    open({ ...quiet, evidence: [...live.evidence, { ...withheld, id: `${withheld.id}_t`, tombstoned: true }] });
    await user.click(await screen.findByRole("tab", { name: /Evidence/ }));
    const releasedRow = screen.getByText(released.caption).closest("li")!;
    expect(within(releasedRow).getByRole("link", { name: /Download/ })).toHaveAttribute(
      "href",
      `/v1/evidence/${released.id}/download`,
    );
    const withheldRow = screen.getAllByText(withheld.caption)[0]!.closest("li")!;
    expect(within(withheldRow).getByText("not released")).toBeInTheDocument();
    expect(within(withheldRow).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("tombstoned")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Download/ })).toHaveLength(
      live.evidence.filter((e) => e.released).length,
    );
  });
});

describe("Management live investigation: what is being written", () => {
  it("regression: a failed refresh of the board keeps the page and the comment being written", async () => {
    let fail = false;
    const api = open(quiet, `/i/${inv.id}`, {
      "GET /management/investigations/:id": () => (fail ? reply(502, { detail: "Bad gateway" }) : quiet),
    });
    await screen.findByRole("heading", { name: inv.title });
    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), { target: { value: "Is FS-01 isolated?" } });
    fail = true;
    const loads = api.called(`GET /management/investigations/${inv.id}`).length;

    await waitFor(() => emitLive(`inv:${inv.id}`, "card"));
    await waitFor(() => expect(api.called(`GET /management/investigations/${inv.id}`).length).toBeGreaterThan(loads));

    expect(screen.queryByText("Could not load this investigation")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: inv.title })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Is FS-01 isolated?");
  });

  it("regression: keeps what was typed after Post comment while the comment was being posted", async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const api = open(quiet, `/i/${inv.id}`, {
      "POST /management/investigations/:id/comments": async () => {
        await held;
        return {};
      },
    });
    const box = await screen.findByRole("textbox", { name: "Comment" });
    fireEvent.change(box, { target: { value: "Is FS-01 isolated?" } });
    fireEvent.click(screen.getByRole("button", { name: /Post comment/ }));
    await waitFor(() => expect(api.called(`POST /management/investigations/${inv.id}/comments`)).toHaveLength(1));
    fireEvent.change(box, { target: { value: "Is FS-01 isolated? And FS-02?" } });
    act(() => release());

    await waitFor(() => expect(box).toHaveValue("And FS-02?"));
    expect(api.called(`POST /management/investigations/${inv.id}/comments`)[0]?.body).toEqual({
      body: "Is FS-01 isolated?",
    });
  });
});
