import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, type ApiCall } from "../test/render";
import { BoardsPage } from "./BoardsPage";
import { me } from "./managementTestKit";
import boardsSample from "../test/fixtures/api/management-investigations.json";
import type { ManagementBoard, Me } from "@shared/types";

const recorded = boardsSample as unknown as ManagementBoard[];
const first = recorded[0]!;
// variants the recording may not have: a draft, and a board of another team that shares the first team's name
const draft: ManagementBoard = {
  ...first,
  id: `${first.id}_draft`,
  number: 902,
  title: "Alert not yet triaged",
  raw_status: "draft",
  status: { code: "draft", label: "Draft", stage: null },
};
const namesake: ManagementBoard = {
  ...first,
  id: `${first.id}_other`,
  number: 903,
  title: "Same name, other team",
  workspace_id: "ws_namesake",
};
const live: Me = { ...me, org: { ...me.org, management_view: "live" } };

/** The page over a server that answers each state with its own boards (the server sorts them into states). */
function open(byState: Partial<Record<string, ManagementBoard[]>>, who: Me = live, url = "/boards") {
  const api = mockApi({
    "GET /management/investigations": (call: ApiCall) => byState[call.query.get("state") ?? "all"] ?? [],
  });
  renderPage(<BoardsPage />, { me: who, path: "/boards", url });
  return api;
}

/** A link whose name contains `text`, as written (a defanged title has brackets a pattern would read). */
const named = (text: string) => (name: string) => name.includes(text);
const rowTitles = () => screen.getAllByRole("listitem").map((li) => within(li).getByRole("link").textContent);
const statesAsked = (api: ReturnType<typeof open>) =>
  api.called("GET /management/investigations").map((c) => c.query.get("state"));

describe("Management boards", () => {
  it("lists the open boards, a draft among them, each linking to its live view", async () => {
    const api = open({ open: [first, draft] });

    const link = await screen.findByRole("link", { name: named(`#${first.number} ${first.title}`) });
    expect(link).toHaveAttribute("href", `/i/${first.id}`);
    expect(within(link).getByText(/^active /)).toBeInTheDocument();
    expect(rowTitles()).toEqual([expect.stringContaining(first.title), expect.stringContaining(draft.title)]);
    expect(screen.getByText(/Every team's investigations, as they are right now/)).toBeInTheDocument();
    expect(statesAsked(api)).toEqual(["open"]);
  });

  it.each([
    { tab: "Closed", state: "closed" },
    { tab: "All", state: "all" },
  ])("asks for $state boards on the $tab tab", async ({ tab, state }) => {
    const user = userEvent.setup({ delay: null });
    const api = open({ open: [first], [state]: [draft] });
    await screen.findByRole("link", { name: named(first.title) });

    await user.click(screen.getByRole("tab", { name: tab }));

    await waitFor(() => expect(rowTitles()).toEqual([expect.stringContaining(draft.title)]));
    expect(statesAsked(api)).toEqual(["open", state]);
  });

  it("tells apart two teams that share a name", async () => {
    const user = userEvent.setup({ delay: null });
    open({ open: [first, namesake] });
    await screen.findByRole("link", { name: named(first.title) });
    const picker = screen.getByRole("combobox", { name: "Filter by team" });
    expect(within(picker).getAllByRole("option")).toHaveLength(3); // all teams, and each of the two

    await user.selectOptions(picker, "ws_namesake");

    expect(rowTitles()).toEqual([expect.stringContaining(namesake.title)]);
  });

  it("says what it lists when Management sees reviewed work only", async () => {
    open({ open: [first] }, me);

    expect(await screen.findByText(/The investigations behind the reports you have received/)).toBeInTheDocument();
  });

  it("says when there is nothing to list", async () => {
    open({ open: [] });

    expect(await screen.findByText("No investigations here")).toBeInTheDocument();
  });
});
