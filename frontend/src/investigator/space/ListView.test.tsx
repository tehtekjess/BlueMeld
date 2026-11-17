import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Investigation, Me } from "@shared/types";
import { failOnce, mockApi, nth, renderPage, reply, type ApiCall } from "../../test/render";
import investigations from "../../test/fixtures/api/workspace-investigations.json";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import { ListView } from "./ListView";

const rows = investigations as unknown as Investigation[];
const first = nth(rows, 0);
const second = nth(rows, 1);
const me = meInvestigator as unknown as Me;
const wsId = nth(me.workspaces, 0).id;
const byNumber = (n: number): Investigation => rows.find((r) => r.number === n)!;

function renderList(routes: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({ "GET /workspaces/:ws/investigations": rows, ...routes });
  const onNew = vi.fn();
  renderPage(<ListView wsId={wsId} onNew={onNew} />, { me: who });
  return Object.assign(api, { onNew });
}

/** The numbers of the rows shown, top to bottom. */
const shownNumbers = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => Number(within(r).getAllByRole("cell")[0]?.textContent));
const tab = (name: RegExp) => screen.getByRole("tab", { name });
/** Open the panel of filters under the search box. */
const openFilters = () => fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
const observableBox = () => screen.getByRole("textbox", { name: "Host, IP or observable" });

describe("investigation list", () => {
  it("keeps the rows while the observable filter asks the server, once typing stops (regression: no rows, a request per keystroke)", async () => {
    let answer: (v: unknown) => void = () => undefined;
    const api = mockApi({
      "GET /workspaces/:ws/investigations": (call: ApiCall) =>
        call.query.get("host") ? new Promise((r) => (answer = r)) : rows,
    });
    renderPage(<ListView wsId="ws_1" onNew={vi.fn()} />);
    expect(await screen.findByText(first.title)).toBeInTheDocument();
    openFilters();
    const box = observableBox();
    for (const v of ["1", "10", "10.", "10.4", "10.4.2"]) fireEvent.change(box, { target: { value: v } });
    expect(screen.getByText(second.title)).toBeInTheDocument(); // still listed while the server is asked
    await waitFor(() => expect(api.calls.filter((c) => c.query.get("host"))).toHaveLength(1));
    expect(api.calls.find((c) => c.query.get("host"))!.query.get("host")).toBe("10.4.2");
    expect(screen.getByText(second.title)).toBeInTheDocument();
    answer([first]);
    await waitFor(() => expect(screen.queryByText(second.title)).not.toBeInTheDocument());
    expect(screen.getByText(first.title)).toBeInTheDocument();
  });

  it("shows a failed load as an error, not as 'No investigations yet'", async () => {
    mockApi({ "GET /workspaces/:ws/investigations": reply(500, { detail: "Database is down" }) });
    renderPage(<ListView wsId="ws_1" onNew={vi.fn()} />);
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Database is down");
    expect(screen.queryByText(/yet/)).not.toBeInTheDocument();
  });

  it("shows a spinner while the list loads", () => {
    renderList({ "GET /workspaces/:ws/investigations": () => new Promise(() => undefined) });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("loads the list again with Try again", async () => {
    let loads = 0;
    renderList({ "GET /workspaces/:ws/investigations": () => (++loads > 1 ? rows : reply(503, { detail: "Busy" })) });

    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByText(first.title)).toBeInTheDocument();
  });

  it("says a team has no investigations yet, what one is for, and how to open one", async () => {
    renderList({ "GET /workspaces/:ws/investigations": [] });

    expect(await screen.findByText("No investigations yet")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Each investigation is a board where the team collects what it finds, builds a timeline, and reports the " +
          "techniques it sees. Start one from an alert, an observation or a hypothesis.",
      ),
    ).toBeInTheDocument();
  });

  it("offers Start an investigation, which opens the new-investigation dialog", async () => {
    const api = renderList({ "GET /workspaces/:ws/investigations": [] });

    fireEvent.click(await screen.findByRole("button", { name: "Start an investigation N" }));

    expect(api.onNew).toHaveBeenCalledTimes(1);
  });

  it("uses the organization's word for investigations (KD-39)", async () => {
    const labels = { ...me.org.labels, investigation: "Inquiry", investigations: "Inquiries" };

    renderList({ "GET /workspaces/:ws/investigations": [] }, { ...me, org: { ...me.org, labels } });

    expect(await screen.findByText("No inquiries yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start an inquiry N" })).toBeInTheDocument();
    expect(screen.getByText(/^Each inquiry is a board/)).toBeInTheDocument();
  });

  it("starts a word that opens with a consonant with 'a'", async () => {
    const labels = { ...me.org.labels, investigation: "Case", investigations: "Cases" };

    renderList({ "GET /workspaces/:ws/investigations": [] }, { ...me, org: { ...me.org, labels } });

    expect(await screen.findByRole("button", { name: "Start a case N" })).toBeInTheDocument();
  });

  it("lists the boards in the order the server sends them", async () => {
    renderList();
    await screen.findByText(first.title);

    expect(shownNumbers()).toEqual(rows.map((r) => r.number));
  });

  it.each([
    ["a click", (row: HTMLElement) => fireEvent.click(row)],
    ["Enter", (row: HTMLElement) => fireEvent.keyDown(row, { key: "Enter" })],
  ])("opens a board with %s", async (_case, open) => {
    renderList();

    open((await screen.findByText(first.title)).closest("tr")!);

    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("ignores other keys on a row", async () => {
    renderList();

    fireEvent.keyDown((await screen.findByText(first.title)).closest("tr")!, { key: "x" });

    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
  });
});

describe("investigation rows", () => {
  const rowOf = async (n: number) => (await screen.findByText(byNumber(n).title)).closest("tr")!;

  it("sums up a board's TTP reports, and shows four techniques then how many more", async () => {
    renderList();

    const row = await rowOf(1);

    expect(row).toHaveTextContent("2 in review · 4 accepted");
    expect(within(row).getByText("+2")).toBeInTheDocument();
    expect(within(row).getByText(nth(byNumber(1).techniques!, 3))).toBeInTheDocument();
    expect(within(row).queryByText(nth(byNumber(1).techniques!, 4))).not.toBeInTheDocument();
  });

  it("shows a dash for a board with no TTP reports", async () => {
    renderList();

    expect(within(await rowOf(5)).getByText("—")).toBeInTheDocument();
  });

  it("marks pending action requests and a board started from a bulletin", async () => {
    const fromBulletin = { ...byNumber(2), bulletin_id: "bul_1", pending_action_requests: 2 };
    renderList({ "GET /workspaces/:ws/investigations": [fromBulletin] });

    const row = await rowOf(2);

    expect(within(row).getByTitle("Started from a bulletin")).toBeInTheDocument();
    expect(within(row).getByTitle("Pending action requests")).toHaveTextContent("2");
  });

  it("shows the hypothesis, or the summary when there is none", async () => {
    renderList();

    expect(within(await rowOf(2)).getByText(byNumber(2).hypothesis!)).toBeInTheDocument();
    expect(within(await rowOf(4)).getByText(byNumber(4).summary)).toBeInTheDocument();
  });

  it("counts a row's observables, events and members, as zero when missing", async () => {
    const bare = { ...byNumber(5), observable_count: undefined, event_count: undefined, members: undefined };
    renderList({ "GET /workspaces/:ws/investigations": [bare] });

    const cells = within(await rowOf(5)).getAllByRole("cell");

    expect([cells[4]?.textContent, cells[5]?.textContent]).toEqual(["0", "0"]);
  });
});

describe("investigation list filters", () => {
  it("counts each status, naming the review stages in the organization's words", async () => {
    renderList();
    await screen.findByText(first.title);

    expect(tab(/^Open/)).toHaveTextContent("Open5");
    expect(tab(/^Under review/)).toHaveTextContent("Under review3");
    expect(tab(/^Under review/)).toHaveAttribute("title", "Has a TTP report with the Fusion cell or Management");
    expect(tab(/^Returned/)).toHaveAttribute("title", "Has a TTP report sent back to the team");
  });

  it("filters by status", async () => {
    renderList();
    await screen.findByText(first.title);

    fireEvent.click(tab(/^Under review/));

    expect(tab(/^Under review/)).toHaveAttribute("aria-selected", "true");
    expect(shownNumbers()).toEqual([4, 3, 1]);
  });

  it("says when nothing matches the filters, and offers no Start button there", async () => {
    renderList();
    await screen.findByText(first.title);

    fireEvent.click(tab(/^Closed/));

    expect(screen.getByText("Nothing matches these filters")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Start an/ })).not.toBeInTheDocument();
  });

  it("filters by text from the search box", async () => {
    renderList();
    await screen.findByText(first.title);

    fireEvent.change(screen.getByRole("textbox", { name: "Search" }), { target: { value: "#3" } });

    expect(shownNumbers()).toEqual([3]);
  });

  it("filters by technique from the panel under the search box", async () => {
    renderList();
    await screen.findByText(first.title);
    openFilters();

    fireEvent.change(screen.getByLabelText("Technique"), { target: { value: "t1558" } });

    expect(shownNumbers()).toEqual([4]);
  });

  it("shows the filters in use as chips once the panel closes", async () => {
    renderList();
    await screen.findByText(first.title);
    openFilters();
    fireEvent.change(screen.getByLabelText("Technique"), { target: { value: "t1558" } });

    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.queryByRole("group", { name: "Filters" })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Filters in use" })).toHaveTextContent("Technique: t1558");
    expect(screen.getByRole("button", { name: /^Filters/ })).toHaveTextContent("1");
  });

  it("removes a filter with its chip's x", async () => {
    renderList();
    await screen.findByText(first.title);
    openFilters();
    fireEvent.change(screen.getByLabelText("Technique"), { target: { value: "t1558" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    fireEvent.click(screen.getByRole("button", { name: "Remove the Technique filter" }));

    expect(shownNumbers()).toEqual(rows.map((r) => r.number));
    expect(screen.queryByRole("list", { name: "Filters in use" })).not.toBeInTheDocument();
  });

  it("clears every filter in the panel at once", async () => {
    renderList();
    await screen.findByText(first.title);
    openFilters();
    fireEvent.change(screen.getByLabelText("Technique"), { target: { value: "t1558" } });
    fireEvent.change(screen.getByLabelText("Opened to"), { target: { value: "2001-01-01" } });

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(shownNumbers()).toEqual(rows.map((r) => r.number));
  });

  it("closes the panel of filters on Escape, keeping what was typed", async () => {
    renderList();
    await screen.findByText(first.title);
    openFilters();
    fireEvent.change(screen.getByLabelText("Technique"), { target: { value: "t1558" } });

    fireEvent.keyDown(screen.getByLabelText("Technique"), { key: "Escape" });

    expect(screen.queryByRole("group", { name: "Filters" })).not.toBeInTheDocument();
    expect(shownNumbers()).toEqual([4]);
  });

  it.each([
    ["Done", () => fireEvent.click(screen.getByRole("button", { name: "Done" }))],
    ["Escape", () => fireEvent.keyDown(screen.getByLabelText("Technique"), { key: "Escape" })],
  ])(
    "gives the focus back to the Filters button when %s closes the panel (regression: it fell to the page)",
    async (_how, close) => {
      renderList();
      await screen.findByText(first.title);
      openFilters();

      close();

      expect(screen.getByRole("button", { name: /^Filters/ })).toHaveFocus();
    },
  );

  it("leaves the focus where a press outside the panel put it", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText(first.title);
    openFilters();

    await user.click(tab(/^Closed/));

    expect(screen.queryByRole("group", { name: "Filters" })).not.toBeInTheDocument();
    expect(tab(/^Closed/)).toHaveFocus();
  });

  it.each([
    ["Opened from", "2099-01-01"],
    ["Opened to", "2001-01-01"],
  ])("filters by %s, a labelled date in the panel", async (label, value) => {
    renderList();
    await screen.findByText(first.title);
    openFilters();

    fireEvent.change(screen.getByLabelText(label), { target: { value } });

    expect(screen.getByText("Nothing matches these filters")).toBeInTheDocument();
  });

  it("shows a spinner while the server looks up an observable", async () => {
    renderList({
      "GET /workspaces/:ws/investigations": (call: ApiCall) =>
        call.query.get("host") ? new Promise(() => undefined) : rows,
    });
    await screen.findByText(first.title);
    openFilters();

    fireEvent.change(observableBox(), { target: { value: "WKS-HR-02" } });

    expect(await screen.findByLabelText("Looking up the observable")).toBeInTheDocument();
  });

  it("says when the observable lookup fails, and keeps the rows", async () => {
    renderList({
      "GET /workspaces/:ws/investigations": (call: ApiCall) =>
        call.query.get("host") ? reply(400, { detail: "Not a valid observable" }) : rows,
    });
    await screen.findByText(first.title);
    openFilters();

    fireEvent.change(observableBox(), { target: { value: "%%" } });

    expect(await screen.findByText("Could not filter by that observable")).toBeInTheDocument();
    expect(screen.getByText("Not a valid observable")).toBeInTheDocument();
    expect(screen.getByText(first.title)).toBeInTheDocument();
  });

  it("filters by the observable again on Try again after the lookup fails", async () => {
    const lookup = failOnce([first]);
    const api = renderList({
      "GET /workspaces/:ws/investigations": (call: ApiCall, params: Record<string, string>) =>
        call.query.get("host") ? lookup(call, params) : rows,
    });
    await screen.findByText(first.title);
    openFilters();
    fireEvent.change(observableBox(), { target: { value: "WKS-HR-02" } });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.queryByText(second.title)).not.toBeInTheDocument());
    expect(screen.getByText(first.title)).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.calls.filter((c) => c.query.get("host"))).toHaveLength(2);
  });

  it("looks up nothing for a single character", async () => {
    renderList();
    await screen.findByText(first.title);
    openFilters();

    fireEvent.change(observableBox(), { target: { value: "1" } });

    expect(screen.queryByLabelText("Looking up the observable")).not.toBeInTheDocument();
    expect(shownNumbers()).toEqual(rows.map((r) => r.number));
  });
});
