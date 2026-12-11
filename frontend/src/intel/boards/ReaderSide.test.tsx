import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { failOnce, nth, reply } from "../../test/render";
import observable from "../../test/fixtures/api/intel-observable.json";
import type { InvestigationObservable } from "@shared/types";
import { never } from "../intelTestKit";
import {
  actions,
  boards,
  boardWith,
  events,
  evidence,
  header,
  inv,
  observables,
  openReader,
  ttps,
} from "./readerTestKit";

/** The reader's side panel. */
const side = async () => within(await screen.findByRole("complementary"));

async function openTab(name: string | RegExp, over: Record<string, unknown> = {}) {
  const api = openReader(over);
  fireEvent.click(await screen.findByRole("tab", { name }));
  return { api, panel: await side() };
}

/** Each list in the side panel: its tab, the part of the board it reads, its load error and its empty state. */
const LISTS: { tab: string; name: string | RegExp; part: string; error: string; empty: string }[] = [
  {
    tab: "TTP reports",
    name: /^TTP reports/,
    part: "ttp-reports",
    error: "Could not load the TTP reports",
    empty: "No TTP reports on this board yet",
  },
  { tab: "Events", name: "Events", part: "events", error: "Could not load the events", empty: "No events" },
  {
    tab: "Observables",
    name: "Observables",
    part: "observables",
    error: "Could not load the observables",
    empty: "No observables tagged",
  },
  { tab: "Evidence", name: "Evidence", part: "evidence", error: "Could not load the evidence", empty: "No evidence" },
];

describe("Intel board reader: side panel lists", () => {
  it.each(LISTS)("shows a spinner while the $tab load", async ({ name, part }) => {
    const { panel } = await openTab(name, { [`GET /investigations/:id/${part}`]: never });

    expect(panel.getByText("Loading…")).toBeInTheDocument();
  });

  it.each(LISTS)("shows a load error with a retry when the $tab fail to load", async ({ name, part, error }) => {
    const { api, panel } = await openTab(name, {
      [`GET /investigations/:id/${part}`]: reply(500, { detail: "Server error" }),
    });

    const shown = await panel.findByTestId("load-error");
    expect(shown).toHaveTextContent(error);
    const before = api.called(`GET /investigations/${inv.id}/${part}`).length;

    fireEvent.click(within(shown).getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called(`GET /investigations/${inv.id}/${part}`)).toHaveLength(before + 1);
  });

  it.each(LISTS)("says so when the board has no $tab", async ({ name, part, empty }) => {
    const { panel } = await openTab(name, { [`GET /investigations/:id/${part}`]: [] });

    expect(await panel.findByText(empty)).toBeInTheDocument();
  });
});

describe("Intel board reader: TTP reports", () => {
  it("lists the board's reports with their status, each opening its review, and counts them on the tab", async () => {
    const accepted = ttps.find((t) => t.status === "accepted")!;

    openReader();

    const panel = await side();
    const links = await panel.findAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual(ttps.map((t) => [t.title, `/t/${t.id}`]));
    expect(panel.getAllByText(accepted.status_label!.label)).toHaveLength(
      ttps.filter((t) => t.status === "accepted").length,
    );
    expect(screen.getByRole("tab", { name: /^TTP reports/ })).toHaveTextContent(`TTP reports${ttps.length}`);
  });
});

describe("Intel board reader: events", () => {
  it("lists every event with its confidence and who recorded it, or the system", async () => {
    const recorded = nth(events, 1);
    const systemEvent = { ...nth(events, 0), created_by_name: null };

    const { panel } = await openTab("Events", { "GET /investigations/:id/events": [systemEvent, ...events.slice(1)] });

    const rows = await panel.findAllByRole("listitem");
    expect(rows).toHaveLength(events.length);
    expect(
      within(nth(rows, 0)).getByText(new RegExp(`^${systemEvent.confidence} confidence · system `)),
    ).toBeInTheDocument();
    expect(
      within(nth(rows, 1)).getByText(new RegExp(`^${recorded.confidence} confidence · ${recorded.created_by_name!} `)),
    ).toBeInTheDocument();
  });
});

describe("Intel board reader: observables", () => {
  const shared = observables.find((o) => o.other_investigations > 0)!;
  const named = observables.find((o) => o.system && !o.other_investigations)!;
  /** The workspace's other boards, as a row's `other_boards` names them. */
  const others: InvestigationObservable["other_boards"] = boards
    .filter((b) => b.workspace_id === inv.workspace_id && b.id !== inv.id)
    .map((b) => ({ id: b.id, number: b.number, title: b.title, status: b.raw_status }));
  const [first, second] = others as [(typeof others)[number], (typeof others)[number]];
  /** The board's observables, the shared value seen on `count` other boards, of which its row names `listed`. */
  const seenOn = (count: number, listed: typeof others) => ({
    "GET /investigations/:id/observables": observables.map((o) =>
      o.observable_id === shared.observable_id ? { ...o, other_investigations: count, other_boards: listed } : o,
    ),
  });

  it("shows each observable's IOC state, mark, the system it names and the other boards it is on", async () => {
    const { panel } = await openTab("Observables", seenOn(1, [first]));

    await panel.findByText(named.value);
    expect(panel.getAllByRole("row")).toHaveLength(observables.length);
    expect(panel.getByText(`${named.mark} · names ${named.system!.label}`)).toBeInTheDocument();
    expect(panel.getByRole("link", { name: /^on 1 other board/ }).closest("td")).toHaveTextContent(
      `${shared.mark} · names ${shared.system!.label} · on 1 other board`,
    );
    expect(panel.getAllByText("IOC", { selector: ".badge" })).toHaveLength(
      observables.filter((o) => o.ioc === "yes").length,
    );
  });

  it("links the one other board a value is on to its reader", async () => {
    const { panel } = await openTab("Observables", seenOn(1, [first]));

    const link = await panel.findByRole("link", { name: `on 1 other board: open #${first.number} ${first.title}` });

    expect(link).toHaveAttribute("href", `/b/${first.id}`);
  });

  it("lists several other boards in a menu, each a link to its reader", async () => {
    const { panel } = await openTab("Observables", seenOn(2, [first, second]));

    fireEvent.click(await panel.findByRole("button", { name: "on 2 other boards: choose one to open" }));

    expect(panel.getByRole("link", { name: `#${second.number} ${second.title} ${second.status}` })).toHaveAttribute(
      "href",
      `/b/${second.id}`,
    );
  });

  it("opens the menu of boards fixed to the window (regression: the table's sideways scroll cut it off)", async () => {
    const { panel } = await openTab("Observables", seenOn(2, [first, second]));

    fireEvent.click(await panel.findByRole("button", { name: "on 2 other boards: choose one to open" }));

    expect(panel.getByRole("link", { name: new RegExp(`^#${first.number} `) }).closest(".menu")).toHaveClass(
      "menu-fixed",
    );
  });

  it("ends a list shorter than the count with 'and N more', which opens the observable's dialog", async () => {
    const { api, panel } = await openTab("Observables", {
      ...seenOn(5, [first, second]),
      "GET /observables/:id": observable,
    });
    fireEvent.click(await panel.findByRole("button", { name: "on 5 other boards: choose one to open" }));

    fireEvent.click(panel.getByRole("button", { name: "and 3 more: see the observable" }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(api.called(`GET /observables/${shared.observable_id}`)).toHaveLength(1);
  });

  it("opens an observable's dialog, naming the board's workspace", async () => {
    const opened = observables.find((o) => o.observable_id === observable.id)!;
    const { api, panel } = await openTab("Observables", { "GET /observables/:id": observable });

    fireEvent.click(await panel.findByRole("button", { name: new RegExp(opened.value.replace(/[.?]/g, "\\$&")) }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(`· ${header.workspace!.name}`)).toBeInTheDocument();
    expect(api.called(`GET /observables/${observable.id}`)).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Intel board reader: evidence", () => {
  const first = nth(evidence, 0);

  it("lists the evidence with its type, release to management, excerpt, hash and a download link", async () => {
    const { panel } = await openTab("Evidence");

    await panel.findByText(new RegExp(`^${first.caption}`));
    expect(panel.getAllByRole("listitem")).toHaveLength(evidence.length);
    expect(panel.getAllByText("management-visible")).toHaveLength(evidence.filter((e) => e.management_visible).length);
    expect(panel.getAllByRole("link", { name: "Download" }).map((a) => a.getAttribute("href"))).toEqual(
      evidence.map((e) => `/v1/evidence/${e.id}/download`),
    );
    expect(
      panel.getByText(
        new RegExp(`^sha256 ${first.sha256.slice(0, 16)}… · ${first.size} B · ${first.uploaded_by_name!}`),
      ),
    ).toBeInTheDocument();
  });

  it("shows a screenshot as a thumbnail that opens the image, with no download button", async () => {
    const shot = { ...first, kind: "image" as const, evidence_type: "screenshot", text: null };

    const { panel } = await openTab("Evidence", { "GET /investigations/:id/evidence": [shot] });

    const img = await panel.findByRole("img", { name: shot.caption });
    expect(img).toHaveAttribute("src", `/v1/evidence/${shot.id}/download?inline=true`);
    expect(img.closest("a")).toHaveAttribute("href", `/v1/evidence/${shot.id}/download?inline=true`);
    expect(panel.getByText("Screenshot")).toBeInTheDocument();
    expect(panel.queryByRole("link", { name: "Download" })).not.toBeInTheDocument();
  });

  it("marks tombstoned evidence and offers neither its image nor a download", async () => {
    const gone = { ...first, kind: "image" as const, tombstoned: true, tombstoned_at: first.created_at };

    const { panel } = await openTab("Evidence", { "GET /investigations/:id/evidence": [gone] });

    expect(await panel.findByText(/· tombstoned$/)).toBeInTheDocument();
    expect(panel.queryByRole("img")).not.toBeInTheDocument();
    expect(panel.queryByRole("link", { name: "Download" })).not.toBeInTheDocument();
  });

  it.each([
    ["a pasted excerpt without a caption", { caption: "", filename: null, kind: "text" }, "Pasted excerpt"],
    ["a file without a caption", { caption: "", filename: "proxy.log", kind: "file" }, "proxy.log"],
    ["an untyped file", { caption: "", filename: null, kind: "file", evidence_type: "custom" }, first.id],
  ])("titles %s", async (_case, o, title) => {
    const { panel } = await openTab("Evidence", { "GET /investigations/:id/evidence": [{ ...first, ...o }] });

    expect(await panel.findByText(new RegExp(`^${title}`))).toBeInTheDocument();
  });

  it.each([
    [399, 399],
    [400, 400],
    [401, 400],
  ])("shows a %i-character excerpt as its first %i characters", async (length, shown) => {
    const { panel } = await openTab("Evidence", {
      "GET /investigations/:id/evidence": [{ ...first, text: "x".repeat(length) }],
    });

    expect(await panel.findByText(/^x+$/)).toHaveTextContent(new RegExp(`^x{${shown}}$`));
  });
});

describe("Intel board reader: actions", () => {
  const executed = nth(actions, 0);
  /** Raised against a target the environment does not know as a system. */
  const raised = { ...executed, status: "raised", target_system: null };

  it("lists the board's action requests with their status, urgency, target and who raised them", async () => {
    const { panel } = await openTab("Actions");

    expect(await panel.findAllByText(executed.status)).toHaveLength(actions.length);
    expect(panel.getAllByText(executed.urgency)).toHaveLength(actions.filter((a) => a.urgency === "urgent").length);
    expect(panel.getByText(executed.target_system!.label)).toBeInTheDocument();
    expect(
      panel.getAllByText(new RegExp(`by ${executed.raised_by_name} · routed to ${executed.executor_group}$`)),
    ).toHaveLength(actions.length);
    expect(panel.queryByRole("link", { name: /Endorse or return/ })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Actions" })).toHaveTextContent(/^Actions$/);
  });

  it("marks an urgent open request, links a raised one to the Actions page, and counts the open ones", async () => {
    const { panel } = await openTab(/^Actions/, {
      "GET /investigations/:id/action-requests": [raised, ...actions.slice(1)],
    });

    const link = await panel.findByRole("link", { name: "Endorse or return →" });
    expect(link).toHaveAttribute("href", "/actions");
    expect(link.closest("li")).toHaveClass("blocking");
    expect(panel.getByText(raised.target, { selector: ".mono" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Actions/ })).toHaveTextContent("Actions1");
  });

  it("shows a spinner, not 'No action requests from this board', while the action requests load", async () => {
    const { panel } = await openTab("Actions", { "GET /investigations/:id/action-requests": never });

    expect(panel.getByText("Loading…")).toBeInTheDocument();
    expect(panel.queryByText("No action requests from this board")).not.toBeInTheDocument();
  });

  it("shows a load error, not 'No action requests from this board', when they fail to load", async () => {
    const { panel } = await openTab("Actions", {
      "GET /investigations/:id/action-requests": reply(500, { detail: "Server error" }),
    });

    const error = await panel.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the action requests");
    expect(error).toHaveTextContent("Server error");
    expect(panel.queryByText("No action requests from this board")).not.toBeInTheDocument();
  });

  it("loads the action requests again on Try again", async () => {
    const { api, panel } = await openTab("Actions", { "GET /investigations/:id/action-requests": failOnce(actions) });
    const error = await panel.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await panel.findAllByText(executed.status)).toHaveLength(actions.length);
    expect(api.called(`GET /investigations/${inv.id}/action-requests`)).toHaveLength(2);
  });

  it("says so when the board has raised no action requests", async () => {
    const { panel } = await openTab("Actions", { "GET /investigations/:id/action-requests": [] });

    expect(await panel.findByText("No action requests from this board")).toBeInTheDocument();
  });
});

describe("Intel board reader: summary", () => {
  it("shows the summaries, the team's assessment, the links, the origin and the adjacent boards", async () => {
    const { panel } = await openTab("Summary");

    expect(await panel.findByText(inv.summary)).toBeInTheDocument();
    expect(panel.getByRole("heading", { name: "Technical summary" })).toBeInTheDocument();
    expect(panel.getByRole("heading", { name: `Summary for ${header.labels.management}` })).toBeInTheDocument();
    expect(panel.getByText(inv.management_summary)).toBeInTheDocument();
    expect(panel.getByText(inv.assessment)).toBeInTheDocument();
    expect(panel.getByText(inv.assessment_confidence!)).toBeInTheDocument();
    expect(panel.getByText("No linked boards.")).toBeInTheDocument();
    expect(panel.getByText(`${inv.origin} · ${inv.origin_detail!}`)).toBeInTheDocument();
    expect(
      panel.getByText(`${header.adjacent_count} in the same ${header.labels.workspace.toLowerCase()}`),
    ).toBeInTheDocument();
  });

  it("says what is not written yet, and falls back to the word workspace", async () => {
    const bare = boardWith(
      { summary: "", management_summary: "", assessment: "", assessment_confidence: null, origin_detail: null },
      { labels: { ...header.labels, workspace: "" } },
    );

    const { panel } = await openTab("Summary", { "GET /investigations/:id": bare });

    expect(await panel.findByText("No summary yet.")).toBeInTheDocument();
    expect(panel.getAllByText("Not written.")).toHaveLength(2);
    expect(panel.getByText(inv.origin)).toBeInTheDocument();
    expect(panel.getByText(`${header.adjacent_count} in the same workspace`)).toBeInTheDocument();
  });

  it("lists linked boards, opening the ones the Intel cell can read", async () => {
    const other = boards.find((b) => b.id !== inv.id)!;
    const links: (typeof header)["links"] = [
      {
        id: 1,
        relation: "duplicate_of",
        direction: "out",
        note: "Same beacon",
        created_by_kind: "user",
        other: { id: other.id, number: other.number, title: other.title, status: "open" },
      },
      {
        id: 2,
        relation: "related_to",
        direction: "in",
        note: "",
        created_by_kind: "user",
        other: { id: null, number: null, title: "A board in another organization", status: null },
      },
    ];

    const { panel } = await openTab("Summary", { "GET /investigations/:id": boardWith({}, { links }) });

    expect(await panel.findByRole("link", { name: `#${other.number} ${other.title}` })).toHaveAttribute(
      "href",
      `/b/${other.id}`,
    );
    expect(panel.getByText("duplicate of")).toBeInTheDocument();
    expect(panel.getByText("Same beacon")).toBeInTheDocument();
    expect(panel.getByText("A board in another organization")).toBeInTheDocument();
    expect(panel.getByText("related to")).toBeInTheDocument();
    expect(panel.getByRole("heading", { name: /^Links/ })).toHaveTextContent(String(links.length));
  });
});
