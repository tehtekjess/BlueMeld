import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, makeMe, mockApi, renderPage, reply } from "../test/render";
import { fmtTime } from "@shared/format";
import { findToast, never } from "./intelTestKit";
import { Bulletins } from "./Bulletins";
import { draft, lead, published, reports, scheduled, workspaces } from "./bulletins/bulletinTestKit";
import listSample from "../test/fixtures/api/intel-bulletins.json";
import type { Bulletin, Me } from "@shared/types";

const listed = listSample as unknown as Bulletin[];
/** One of each: a draft with no text yet, a scheduled one for two teams, and the recorded published one. */
const blankDraft: Bulletin = { ...draft, body: "", what_to_look_for: "", created_by_name: null };
const forTwoTeams: Bulletin = { ...scheduled, all_workspaces: false, workspace_ids: workspaces.map((w) => w.id) };
const mixed = [blankDraft, forTwoTeams, ...listed];
const fromReportsRoute = "POST /intel/bulletins/from-ttp-reports";

function renderList(routes: Record<string, unknown> = {}, me: Me = lead) {
  const api = mockApi({
    "GET /intel/bulletins": mixed,
    "GET /intel/ttp-reports": reports,
    [fromReportsRoute]: draft,
    ...routes,
  });
  renderPage(<Bulletins />, { me, path: "/bulletins" });
  return api;
}

async function openTabNamed(name: RegExp) {
  await userEvent.click(await screen.findByRole("tab", { name }));
}

describe("Advisories list: states", () => {
  it("shows a spinner while the list loads", () => {
    renderList({ "GET /intel/bulletins": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error in the org's words, and the list once Try again succeeds", async () => {
    let failing = true;
    const api = renderList({
      "GET /intel/bulletins": () => (failing ? reply(500, { detail: "Database unavailable" }) : mixed),
    });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the advisories");
    failing = false;
    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("link", { name: /No text yet/ })).toBeInTheDocument();
    expect(api.called("GET /intel/bulletins")).toHaveLength(2);
  });

  it.each([
    [/Drafts/, "No draft advisories"],
    [/Scheduled/, "No scheduled advisories"],
    [/Published/, "No published advisories"],
  ])("says when a tab (%s) is empty", async (tab, empty) => {
    renderList({ "GET /intel/bulletins": [] });

    await openTabNamed(tab);

    expect(screen.getByText(empty)).toBeInTheDocument();
  });

  it("uses the default words when the organization has none", async () => {
    const plain = makeMe({ org_roles: ["intel"], apps: ["intel"], workspaces: [] });
    renderList({ "GET /intel/bulletins": [] }, plain);

    expect(await screen.findByText("No draft bulletins")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bulletins" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New bulletin" })).toBeInTheDocument();
  });
});

describe("Advisories list: rows", () => {
  it("counts the advisories in each status on the tabs", async () => {
    renderList();

    expect(await screen.findByRole("tab", { name: /^Drafts\s*1$/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /^Scheduled\s*1$/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: new RegExp(`^Published\\s*${listed.length}$`) })).toBeInTheDocument();
  });

  it("shows a draft without text as such, with when it was created", async () => {
    renderList();

    const row = await screen.findByRole("link", { name: /No text yet/ });

    expect(row).toHaveAttribute("href", `/bulletins/${blankDraft.id}`);
    expect(row).toHaveTextContent(/Created /);
    expect(within(row).queryByText(/^by /)).not.toBeInTheDocument();
  });

  it("shows when a scheduled advisory goes out, and how many teams it goes to", async () => {
    renderList();
    await openTabNamed(/Scheduled/);

    const row = screen.getByRole("link", { name: new RegExp(forTwoTeams.title) });

    expect(row).toHaveTextContent(fmtTime(forTwoTeams.scheduled_for));
    expect(within(row).getByText(`${workspaces.length} blue teams`)).toBeInTheDocument();
  });

  it("shows a published advisory with its marking, author, preview and contents", async () => {
    renderList();
    await openTabNamed(/Published/);

    const row = screen.getByRole("link", { name: new RegExp(published.title) });

    expect(within(row).getByText(`TLP:${published.tlp}`)).toBeInTheDocument();
    expect(within(row).getByText(`by ${published.created_by_name!}`)).toBeInTheDocument();
    expect(within(row).getByText(published.what_to_look_for)).toBeInTheDocument();
    expect(within(row).getByText(`${published.technique_ids.length} techniques`)).toBeInTheDocument();
    expect(within(row).getByText(`${published.indicators.length} indicators`)).toBeInTheDocument();
    expect(within(row).getByText("all blue teams")).toBeInTheDocument();
    expect(row).toHaveTextContent(/Published /);
  });

  it("previews the body when there is nothing under what to look for", async () => {
    renderList({ "GET /intel/bulletins": [{ ...draft, what_to_look_for: "" }] });

    expect(await screen.findByText(draft.body)).toBeInTheDocument();
  });

  it("counts no teams for a targeted advisory without its team list", async () => {
    renderList({ "GET /intel/bulletins": [{ ...draft, all_workspaces: false, workspace_ids: undefined }] });

    expect(await screen.findByText("0 blue teams")).toBeInTheDocument();
  });

  it("opens the composer for a new advisory", async () => {
    renderList();

    await userEvent.click(await screen.findByRole("button", { name: "New advisory" }));

    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });
});

describe("Advisories list: new from TTP reports", () => {
  async function openFromReports() {
    await userEvent.click(await screen.findByRole("button", { name: "New from TTP reports" }));
    return screen.getByRole("dialog");
  }

  it("lists the accepted reports and those with Management by default", async () => {
    const api = renderList();

    const dialog = await openFromReports();

    expect(await within(dialog).findAllByRole("checkbox")).toHaveLength(reports.length);
    expect(within(dialog).getByRole("combobox", { name: "Which reports" })).toHaveValue("accepted,with_management");
    expect(api.called("GET /intel/ttp-reports")[0]?.query.get("status")).toBe("accepted,with_management");
    expect(within(dialog).getByRole("button", { name: "Draft from 0 reports" })).toBeDisabled();
  });

  it("drafts from the reports picked and opens the draft", async () => {
    const api = renderList();
    const dialog = await openFromReports();

    await userEvent.click(await within(dialog).findByRole("checkbox", { name: new RegExp(reports[0]!.title) }));
    expect(within(dialog).getByRole("button", { name: "Draft from 1 report" })).toBeEnabled();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(reports[1]!.title) }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Draft from 2 reports" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
    expect(api.called(fromReportsRoute)[0]?.body).toEqual({ ttp_report_ids: [reports[0]!.id, reports[1]!.id] });
    expect(await findToast("Draft created from the selected reports")).toBeInTheDocument();
  });

  it("unpicks a report", async () => {
    renderList();
    const dialog = await openFromReports();
    const box = await within(dialog).findByRole("checkbox", { name: new RegExp(reports[0]!.title) });

    await userEvent.click(box);
    await userEvent.click(box);

    expect(within(dialog).getByRole("button", { name: "Draft from 0 reports" })).toBeDisabled();
  });

  it("asks again for the scope chosen", async () => {
    const api = renderList();
    const dialog = await openFromReports();

    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Which reports" }), "accepted");

    await waitFor(() =>
      expect(api.called("GET /intel/ttp-reports").map((c) => c.query.get("status"))).toEqual([
        "accepted,with_management",
        "accepted",
      ]),
    );
  });

  it("says when there are no reports in the scope", async () => {
    renderList({ "GET /intel/ttp-reports": [] });

    const dialog = await openFromReports();

    expect(await within(dialog).findByText("No TTP reports here yet")).toBeInTheDocument();
  });

  it("shows a load error instead of 'No TTP reports here yet' when the reports fail to load (regression KD-23)", async () => {
    renderList({ "GET /intel/ttp-reports": reply(500, { detail: "Database unavailable" }) });

    const dialog = await openFromReports();

    expect(await within(dialog).findByTestId("load-error")).toHaveTextContent("Database unavailable");
    expect(within(dialog).queryByText("No TTP reports here yet")).not.toBeInTheDocument();
  });

  it("loads the reports again on Try again (regression KD-23)", async () => {
    const api = renderList({ "GET /intel/ttp-reports": failOnce(reports) });
    const dialog = await openFromReports();
    const error = await within(dialog).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(dialog).findAllByRole("checkbox")).toHaveLength(reports.length);
    expect(api.called("GET /intel/ttp-reports")).toHaveLength(2);
  });

  it("keeps the dialog open and says why when the draft cannot be made", async () => {
    renderList({ [fromReportsRoute]: reply(422, { detail: "Pick at least one TTP report" }) });
    const dialog = await openFromReports();

    await userEvent.click(await within(dialog).findByRole("checkbox", { name: new RegExp(reports[0]!.title) }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Draft from 1 report" }));

    expect(await findToast("Pick at least one TTP report")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });

  it("closes on Cancel", async () => {
    renderList();
    const dialog = await openFromReports();

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Advisories: drafting from reports across scopes", () => {
  it("regression: drafts only from the picked reports the chosen scope shows", async () => {
    const first = reports[0]!;
    const api = renderList({
      "GET /intel/ttp-reports": (call: { query: URLSearchParams }) =>
        call.query.get("status") === "accepted" ? reports.slice(1) : reports,
      [fromReportsRoute]: draft,
    });
    await userEvent.click(await screen.findByRole("button", { name: "New from TTP reports" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(await within(dialog).findByRole("checkbox", { name: new RegExp(first.title) }));
    const second = reports[1]!;
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Which reports" }), "accepted");
    await waitFor(() => expect(within(dialog).queryByRole("checkbox", { name: new RegExp(first.title) })).toBeNull());

    expect(within(dialog).getByRole("button", { name: /Draft from/ })).toHaveTextContent("Draft from 0 reports");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(second.title) }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Draft from 1 report" }));

    await waitFor(() => expect(api.called(fromReportsRoute)).toHaveLength(1));
    expect(api.called(fromReportsRoute)[0]?.body).toEqual({ ttp_report_ids: [second.id] });
  });
});
