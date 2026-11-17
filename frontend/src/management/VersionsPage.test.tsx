import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply, type ApiCall } from "../test/render";
import { VersionsPage } from "./VersionsPage";
import { me } from "./managementTestKit";
import versions from "../test/fixtures/api/management-versions.json";
import { fmtTime } from "@shared/format";
import type { Version } from "@shared/types";

const pending = versions[0]! as Version;
// variants the demo doesn't have: a GREEN report from another team about another actor, accepted
const other: Version = {
  ...pending,
  id: `${pending.id}_b`,
  key: "BLUE2-T1",
  title: "BLUE2-T1 Phishing on MAIL-02",
  tlp: "GREEN",
  workspace_id: "ws_blue2",
  workspace_name: "Blue team 2",
  threat_actor: { ...pending.threat_actor!, id: "ta_other", name: "ALPHA KITTEN" },
};
const accepted: Version = { ...pending, state: "accepted", accepted_at: pending.created_at, acknowledged: true };

function open(rows: Version[] | ((call: ApiCall) => unknown), url = "/versions") {
  const api = mockApi({ "GET /management/versions": rows, "GET /teams": [] });
  renderPage(<VersionsPage />, { me, path: "/versions", url });
  return api;
}

const rowTitles = () => screen.getAllByRole("listitem").map((li) => within(li).getByRole("link").textContent);
const stateAsked = (api: ReturnType<typeof open>) =>
  api.called("GET /management/versions").map((c) => c.query.get("state"));

describe("Management reports", () => {
  it("lists the reports awaiting a decision, linking each", async () => {
    const api = open(versions as Version[]);
    const link = await screen.findByRole("link", { name: /Archive via Utility on FS-01/ });
    expect(link).toHaveAttribute("href", `/v/${pending.id}`);
    expect(link).toHaveTextContent(pending.management_text);
    expect(within(link).getByText(/^forwarded /)).toBeInTheDocument();
    expect(stateAsked(api)).toEqual(["pending"]);
    expect(screen.getByRole("tab", { name: "Awaiting decision" })).toHaveAttribute("aria-selected", "true");
  });

  it.each([
    { tab: "Accepted", state: "accepted" },
    { tab: "Returned", state: "returned,recalled" },
    { tab: "All", state: "all" },
  ])("asks for $state reports on the $tab tab", async ({ tab, state }) => {
    const user = userEvent.setup({ delay: null });
    const api = open([]);
    await screen.findByText("Nothing is awaiting a decision");
    await user.click(screen.getByRole("tab", { name: tab }));
    await waitFor(() => expect(stateAsked(api)).toEqual(["pending", state]));
    expect(await screen.findByText("No reports match")).toBeInTheDocument();
  });

  it("opens on the tab in the link, and on Awaiting decision for an unknown one", async () => {
    const api = open([], "/versions?state=accepted");
    expect(await screen.findByRole("tab", { name: "Accepted" })).toHaveAttribute("aria-selected", "true");
    expect(stateAsked(api)).toEqual(["accepted"]);
  });

  it("treats an unknown tab in the link as Awaiting decision", async () => {
    const api = open([], "/versions?state=bogus");
    expect(await screen.findByText("Nothing is awaiting a decision")).toBeInTheDocument();
    expect(stateAsked(api)).toEqual(["pending"]);
  });

  it("shows an accepted report as accepted and acknowledged", async () => {
    open([accepted], "/versions?state=accepted");
    const link = await screen.findByRole("link", { name: /Archive via Utility/ });
    expect(within(link).getByText(/^accepted /)).toBeInTheDocument();
    expect(within(link).getByText("acknowledged")).toBeInTheDocument();
    expect(within(link).queryByText(/^forwarded /)).not.toBeInTheDocument();
  });

  it("marks a report moved from another actor", async () => {
    open([{ ...pending, reattributed_from: { id: "ta_x", name: "Unattributed", is_default: false } }]);
    expect(await screen.findByText(/moved from Unattributed/)).toBeInTheDocument();
  });

  it("filters by TLP, with a count per level, and clears the filter", async () => {
    const user = userEvent.setup({ delay: null });
    open([pending, other]);
    const chips = await screen.findByRole("group", { name: "Filter by TLP" });
    expect(
      within(chips)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["TLP:GREEN1", "TLP:AMBER1"]);
    await user.click(within(chips).getByRole("button", { name: /GREEN/ }));
    expect(within(chips).getByRole("button", { name: /GREEN/ })).toHaveAttribute("aria-pressed", "true");
    expect(rowTitles()).toEqual([expect.stringContaining("Phishing on MAIL-02")]);
    await user.click(within(chips).getByRole("button", { name: "Clear" }));
    expect(rowTitles()).toHaveLength(2);
  });

  it("says nothing matches when the TLP filter leaves nothing", async () => {
    const user = userEvent.setup({ delay: null });
    open([pending, other], "/versions?tlp=RED");
    // the RED chip shows from the start (it is on); wait for the reports before reading the result
    expect(await screen.findByText("Nothing is awaiting a decision")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /AMBER/ }));
    expect(rowTitles()).toEqual([expect.stringContaining("Archive via Utility")]);
  });

  it.each([
    { picker: "Filter by threat actor", choose: "ta_other", shown: "Phishing on MAIL-02" },
    { picker: "Filter by team", choose: "Blue team 1", shown: "Archive via Utility" },
  ])("narrows the list with the $picker picker", async ({ picker, choose, shown }) => {
    const user = userEvent.setup({ delay: null });
    open([pending, other]);
    await user.selectOptions(await screen.findByRole("combobox", { name: picker }), choose);
    expect(rowTitles()).toEqual([expect.stringContaining(shown)]);
    await user.selectOptions(screen.getByRole("combobox", { name: picker }), "");
    expect(rowTitles()).toHaveLength(2);
  });

  it("offers no actor or team picker when there is only one of each", async () => {
    open([pending]);
    await screen.findByRole("link", { name: /Archive via Utility/ });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("shows a load error with Try again, which loads the reports again", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(() => reply(500, { detail: "Database unavailable" }));
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the reports");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(stateAsked(api)).toEqual(["pending", "pending"]));
  });

  it("shows a spinner while the reports load", () => {
    open([]);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});

describe("Management reports: filters and times", () => {
  it("regression: hovering 'accepted … ago' shows when it was accepted, not when it was forwarded", async () => {
    const acceptedLater: Version = {
      ...accepted,
      created_at: "2026-09-01T10:00:00Z",
      accepted_at: "2026-09-20T15:30:00Z",
    };
    open([acceptedLater], "/versions?state=accepted");

    expect(await screen.findByText(/^accepted /)).toHaveAttribute("title", fmtTime(acceptedLater.accepted_at));
  });

  it("regression: a team filter stays shown, and can be cleared, when the tab has none of its reports", async () => {
    const user = userEvent.setup({ delay: null });
    open([pending], "/versions?ws=Blue%20team%202");

    const picker = await screen.findByRole("combobox", { name: "Filter by team" });
    expect(picker).toHaveValue("Blue team 2");
    await user.selectOptions(picker, "");

    expect(await screen.findByRole("link", { name: /Archive via Utility on FS-01/ })).toBeInTheDocument();
  });

  it("regression: an actor filter stays shown when the tab has none of its reports", async () => {
    open([pending], "/versions?actor=ta_other");

    expect(await screen.findByRole("combobox", { name: "Filter by threat actor" })).toHaveValue("ta_other");
  });

  it("regression: a TLP level that is on keeps its chip when no report has it", async () => {
    open([pending], "/versions?tlp=RED");

    const chip = await screen.findByRole("button", { name: /TLP:RED/ });
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(chip).toHaveTextContent("0");
  });
});
