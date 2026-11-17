import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Card, TTPReport } from "@shared/types";
import { failOnce, latestToast, reply } from "../../../test/render";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import versions from "../../../test/fixtures/api/ttp-report-versions.json";
import replay from "../../../test/fixtures/api/ttp-report-replay.json";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import { archivedBoard, closedPerms, recordedBoard } from "../boardTestKit";
import { draft, drawerOf, inv, liveGap, openDrawer, report } from "./ttpTestKit";

const other = adjacent[0]!.investigation;
const version = versions[0]!;
const CONFIDENCE_GAP = liveGap("core_confidence", "Set your confidence in this report.", "confidence");
const leadPerms = recordedBoard.permissions;
const memberPerms = { ...leadPerms, lead: false };

function more(d: HTMLElement): void {
  fireEvent.click(within(d.querySelector<HTMLElement>(".drawer-head")!).getByRole("button", { name: "More" }));
}

function menuItems(d: HTMLElement): string[] {
  more(d);
  return Array.from(d.querySelectorAll(".drawer-head .menu button")).map((b) => b.textContent.trim());
}

function modal(): HTMLElement {
  return document.querySelector<HTMLElement>(".modal")!;
}

describe("TTP drawer: Check and Submit", () => {
  it("checks the report against its template", async () => {
    const t = draft();
    const { api, ctx } = openDrawer(t, { "POST /ttp-reports/:id/check": {} });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: "Check" }));

    expect(await screen.findByText("Checked against the template")).toBeInTheDocument();
    expect(api.called(`POST /ttp-reports/${t.id}/check`)).toHaveLength(1);
    expect(ctx.changed).toHaveBeenCalled();
  });

  it("says why a check failed", async () => {
    const t = draft();
    openDrawer(t, { "POST /ttp-reports/:id/check": reply(500, { detail: "The template could not be read" }) });

    fireEvent.click(within(await drawerOf(t)).getByRole("button", { name: "Check" }));

    expect(await screen.findByText("The template could not be read")).toBeInTheDocument();
  });

  it("runs Check and Submit one at a time (regression: one finishing re-enabled the other mid-flight)", async () => {
    const t = draft({ gaps: [CONFIDENCE_GAP] });
    const { api } = openDrawer(t, {
      "POST /ttp-reports/:id/check": () => new Promise(() => undefined),
      "POST /ttp-reports/:id/submit": {},
    });
    const d = await drawerOf(t);
    fireEvent.click(within(d).getByRole("button", { name: "Check" }));
    await waitFor(() => expect(api.called(`POST /ttp-reports/${t.id}/check`)).toHaveLength(1));

    fireEvent.click(within(d).getByRole("button", { name: "Submit to Fusion cell" }));
    fireEvent.click(within(d).getByRole("button", { name: "Check to waive" }));

    expect(within(d).getByRole("button", { name: "Submit to Fusion cell" })).toBeDisabled();
    expect(api.called(`POST /ttp-reports/${t.id}/submit`)).toEqual([]);
    expect(api.called(`POST /ttp-reports/${t.id}/check`)).toHaveLength(1);
  });

  it("submits to the Fusion cell", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/submit": {} });

    fireEvent.click(within(await drawerOf(t)).getByRole("button", { name: "Submit to Fusion cell" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Submitted to the Fusion cell"));
    expect(api.called(`POST /ttp-reports/${t.id}/submit`)).toHaveLength(1);
  });

  it("refuses to submit with a required gap, and says so over the gaps", async () => {
    const t = draft({ confidence: undefined, gaps: [CONFIDENCE_GAP] });
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    openDrawer(t, {
      "POST /ttp-reports/:id/submit": reply(409, {
        detail: {
          message: "Fill or waive the required items before submitting",
          gaps: [{ ...CONFIDENCE_GAP, id: "gap_1" }],
        },
      }),
    });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: "Submit to Fusion cell" }));

    expect(await within(d).findByText(/Not submitted: fill or waive the 1 required item below\./)).toBeInTheDocument();
    expect(within(d).getByText("1 item to fill or waive")).toBeInTheDocument();
    expect(scrolled.mock.contexts).toContain(d.querySelector(".tf-gaps"));
  });

  it("says why a submit failed for another reason", async () => {
    const t = draft();
    openDrawer(t, { "POST /ttp-reports/:id/submit": reply(403, { detail: "Only the team submits" }) });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: "Submit to Fusion cell" }));

    expect(await screen.findByText("Only the team submits")).toBeInTheDocument();
    expect(within(d).queryByText(/Not submitted/)).not.toBeInTheDocument();
  });

  it("offers no Check or Submit on a report under review", async () => {
    const t = report();
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d).queryByRole("button", { name: "Check" })).not.toBeInTheDocument();
    expect(within(d).queryByRole("button", { name: /Submit to/ })).not.toBeInTheDocument();
  });
});

describe("TTP drawer: withdraw and reopen", () => {
  it.each([
    ["a draft, to the team", draft(), leadPerms, ["Replay on the map", "Withdraw…"]],
    ["a report under review", report(), leadPerms, ["Replay on the map"]],
    [
      "an accepted report, to a lead",
      report({ raw_status: "accepted" }),
      leadPerms,
      ["Replay on the map", "Withdraw…", "Reopen for an update"],
    ],
    [
      "an accepted report, to a member",
      report({ raw_status: "accepted" }),
      memberPerms,
      ["Replay on the map", "Withdraw…"],
    ],
    [
      "a withdrawn report, to a lead",
      report({ raw_status: "withdrawn" }),
      leadPerms,
      ["Replay on the map", "Reopen for an update"],
    ],
    [
      "a draft, outside the team",
      draft(),
      { ...leadPerms, team: false, lead: false, intel: true },
      ["Replay on the map"],
    ],
  ])("offers %s what may be done", async (_what, t, perms, items) => {
    openDrawer(t, {}, { perms });

    expect(menuItems(await drawerOf(t))).toEqual(items);
  });

  it("offers neither Withdraw nor Reopen while the incident is archived", async () => {
    const t = report({ raw_status: "accepted" });
    openDrawer(t, {}, { board: archivedBoard() });

    expect(menuItems(await drawerOf(t))).toEqual(["Replay on the map"]);
  });

  it("withdraws a report with a reason", async () => {
    const t = draft();
    const { api, ctx } = openDrawer(t, { "POST /ttp-reports/:id/withdraw": {} });
    const d = await drawerOf(t);
    more(d);
    fireEvent.click(within(d).getByRole("button", { name: /Withdraw/ }));

    expect(within(modal()).getByRole("heading", { name: `Withdraw ${t.key}?` })).toBeInTheDocument();
    const confirm = within(modal()).getByRole("button", { name: "Withdraw" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(modal()).getByPlaceholderText("Why (for example: duplicate of BLUE1-T4)"), {
      target: { value: "Duplicate of BLUE1-T4" },
    });
    fireEvent.click(confirm);

    expect(await screen.findByText(`${t.key} withdrawn`)).toBeInTheDocument();
    expect(api.called(`POST /ttp-reports/${t.id}/withdraw`).map((c) => c.body)).toEqual([
      { reason: "Duplicate of BLUE1-T4" },
    ]);
    expect(ctx.changed).toHaveBeenCalled();
    await waitFor(() => expect(document.querySelector(".modal")).toBeNull());
  });

  it("says that withdrawing an accepted report recalls its version from Management", async () => {
    const v = { id: "ver_1", number: 2, state: "accepted" as const, tlp: "AMBER", created_at: "", accepted_at: "" };
    const t = report({ raw_status: "accepted", current_version: v });
    openDrawer(t);
    const d = await drawerOf(t);
    more(d);
    fireEvent.click(within(d).getByRole("button", { name: /Withdraw/ }));

    expect(
      within(modal()).getByText(/Its accepted v2 is recalled from Management, with your reason\./),
    ).toBeInTheDocument();
  });

  it("keeps the withdraw dialog open with the server's reason when it is refused", async () => {
    const t = draft();
    openDrawer(t, { "POST /ttp-reports/:id/withdraw": reply(409, { detail: "The report is under review" }) });
    const d = await drawerOf(t);
    more(d);
    fireEvent.click(within(d).getByRole("button", { name: /Withdraw/ }));
    fireEvent.change(within(modal()).getByPlaceholderText(/^Why/), { target: { value: "Wrong technique" } });

    fireEvent.click(within(modal()).getByRole("button", { name: "Withdraw" }));

    expect(await within(modal()).findByRole("alert")).toHaveTextContent("The report is under review");
  });

  it("cancels a withdraw", async () => {
    const t = draft();
    const { api } = openDrawer(t);
    const d = await drawerOf(t);
    more(d);
    fireEvent.click(within(d).getByRole("button", { name: /Withdraw/ }));

    fireEvent.click(within(modal()).getByRole("button", { name: "Cancel" }));

    expect(document.querySelector(".modal")).toBeNull();
    expect(api.calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("reopens an accepted report for an update, saying who sees the next version", async () => {
    const t = report({ raw_status: "accepted" });
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/reopen": {} });
    const d = await drawerOf(t);
    more(d);
    fireEvent.click(within(d).getByRole("button", { name: /Reopen for an update/ }));

    expect(
      within(modal()).getByText(/the Fusion cell reviews the change and Management receives the next version/),
    ).toBeInTheDocument();
    fireEvent.click(within(modal()).getByRole("button", { name: "Reopen" }));

    expect(await screen.findByText(`${t.key} reopened`)).toBeInTheDocument();
    expect(api.called(`POST /ttp-reports/${t.id}/reopen`)).toHaveLength(1);
  });

  it("keeps the reopen dialog open with the server's reason when it is refused", async () => {
    const t = report({ raw_status: "accepted" });
    const { ctx } = openDrawer(t, {
      "POST /ttp-reports/:id/reopen": reply(409, { detail: "Only an accepted or withdrawn report can be reopened" }),
    });
    const d = await drawerOf(t);
    more(d);
    fireEvent.click(within(d).getByRole("button", { name: /Reopen for an update/ }));

    fireEvent.click(within(modal()).getByRole("button", { name: "Reopen" }));

    expect(await within(modal()).findByRole("alert")).toHaveTextContent(
      "Only an accepted or withdrawn report can be reopened",
    );
    expect(ctx.changed).not.toHaveBeenCalled();
  });

  it("offers Withdraw… on a closed board's draft, which organizes the work without changing the board", async () => {
    const t = draft();
    const { api } = openDrawer(t, { "POST /ttp-reports/:id/withdraw": {} }, { perms: closedPerms() });
    const d = await drawerOf(t);
    more(d);

    fireEvent.click(within(d).getByRole("button", { name: /Withdraw/ }));
    fireEvent.change(within(modal()).getByPlaceholderText(/^Why/), { target: { value: "Duplicate of BLUE1-T4" } });
    fireEvent.click(within(modal()).getByRole("button", { name: "Withdraw" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(`${t.key} withdrawn`));
    expect(api.called(`POST /ttp-reports/${t.id}/withdraw`)).toHaveLength(1);
  });
});

describe("TTP drawer: replay", () => {
  it("plays the report's events over the drawer; Escape closes the replay, then the drawer", async () => {
    const t = report();
    const { onClose } = openDrawer(t, { "GET /ttp-reports/:id/replay": replay });
    const d = await drawerOf(t);
    more(d);

    fireEvent.click(within(d).getByRole("button", { name: /Replay on the map/ }));
    expect(await screen.findByText("Draft replay of this report's events")).toBeInTheDocument();
    fireEvent.keyDown(d, { key: "Escape" });

    expect(screen.queryByText("Draft replay of this report's events")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(d, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("says when the report has no timed events to replay", async () => {
    const t = report();
    openDrawer(t, { "GET /ttp-reports/:id/replay": { ...replay, steps: [] } });
    const d = await drawerOf(t);
    more(d);

    fireEvent.click(within(d).getByRole("button", { name: /Replay on the map/ }));

    expect(await screen.findByText("No timed events to replay yet")).toBeInTheDocument();
  });

  it("says why the replay could not load", async () => {
    const t = report();
    openDrawer(t, { "GET /ttp-reports/:id/replay": reply(500, { detail: "Replay unavailable" }) });
    const d = await drawerOf(t);
    more(d);

    fireEvent.click(within(d).getByRole("button", { name: /Replay on the map/ }));

    expect(await screen.findByText("Replay unavailable")).toBeInTheDocument();
  });
});

describe("TTP drawer: the frame", () => {
  it("takes the focus when it opens, and Close closes it", async () => {
    const t = report();
    const { onClose } = openDrawer(t);
    const d = await drawerOf(t);

    expect(d).toHaveFocus();
    fireEvent.click(within(d.querySelector<HTMLElement>(".drawer-head")!).getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalled();
  });

  it("leaves an Escape another part of the page already handled", async () => {
    const t = report();
    const { onClose } = openDrawer(t);
    const d = await drawerOf(t);
    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();

    d.dispatchEvent(handled);
    fireEvent.keyDown(d, { key: "Enter" });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("says a report that isn't there may have been withdrawn or moved", async () => {
    const t = report();
    openDrawer(t, { "GET /ttp-reports/:id": reply(404, { detail: "TTP report not found" }) });

    expect(await screen.findByText("It may have been withdrawn or moved with a merge.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "TTP report" })).toBeInTheDocument();
  });

  it("loads the report again after a failure", async () => {
    const t = report();
    let fail = true;
    openDrawer(t, { "GET /ttp-reports/:id": () => (fail ? reply(500, { detail: "Database is down" }) : t) });
    await screen.findByText("Could not load this TTP report");

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await drawerOf(t)).toBeInTheDocument();
  });
});

describe("TTP drawer: read-only reports", () => {
  it("shows what the reviewer asked for on a returned report", async () => {
    const t = draft({
      raw_status: "returned",
      returned_feedback: {
        stage_label: "Fusion cell",
        feedback: "Name the archive's source path.",
        questions: ["Was the archive exfiltrated?", "Which account ran 7z.exe?"],
        at: "2026-09-22T09:00:00Z",
        version: 2,
      },
    });
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d).getByText("Returned by Fusion cell")).toBeInTheDocument();
    expect(within(d).getByText("v2")).toBeInTheDocument();
    expect(within(d).getByText("Name the archive's source path.")).toBeInTheDocument();
    expect(
      within(d)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(expect.arrayContaining(["Was the archive exfiltrated?", "Which account ran 7z.exe?"]));
  });

  it("shows a returned report's banner without feedback, version or questions", async () => {
    const t = draft({
      raw_status: "returned",
      returned_feedback: { stage_label: "Management", feedback: "", questions: [], at: "2026-09-22T09:00:00Z" },
    });
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d).getByText("Returned by Management")).toBeInTheDocument();
    expect(within(d).getByText("Fix what they asked, then submit again.")).toBeInTheDocument();
  });

  it("shows a frozen report as a view, with why it is frozen", async () => {
    const t = report();
    openDrawer(t);
    const d = await drawerOf(t);

    expect(within(d).getByRole("heading", { name: t.title })).toBeInTheDocument();
    expect(
      within(d).getByText(
        "Frozen while Management decides on it. Comment below; the Fusion cell can return it to you.",
      ),
    ).toBeInTheDocument();
    expect(within(d).queryByRole("textbox", { name: "Behavior" })).not.toBeInTheDocument();
  });

  it("shows no title heading for an untitled frozen report", async () => {
    const t = report({ title: "" });
    openDrawer(t);
    const d = await drawerOf(t);

    expect(d.querySelector(".drawer-title")).toBeNull();
  });

  it("says a closed board's draft is read-only", async () => {
    const t = draft();
    openDrawer(t, {}, { perms: closedPerms() });
    const d = await drawerOf(t);

    expect(within(d).getByText("Read-only on this board.")).toBeInTheDocument();
  });

  it("sends the team to the board another board's report belongs to", async () => {
    const t = draft({
      investigation_id: other.id,
      investigations: [
        ...report().investigations,
        { id: other.id, number: other.number, title: other.title, status: "open" },
      ],
    });
    const { ctx } = openDrawer(t);
    const d = await drawerOf(t);
    expect(
      within(d).getByText(`This report belongs to #${other.number} ${other.title}; edit it there.`),
    ).toBeInTheDocument();

    fireEvent.click(within(d).getByRole("button", { name: "Go there" }));

    expect(ctx.adjacency.hop).toHaveBeenCalledWith({ id: other.id, number: other.number, title: other.title }, t.id);
  });

  it("goes to a board it can't name by its id alone", async () => {
    const t = draft({ investigation_id: other.id, investigations: [] });
    const { ctx } = openDrawer(t);

    fireEvent.click(within(await drawerOf(t)).getByRole("button", { name: "Go there" }));

    expect(ctx.adjacency.hop).toHaveBeenCalledWith({ id: other.id, number: 0, title: "" }, t.id);
  });
});

describe("TTP drawer: the Fusion cell's zone", () => {
  it("says the Fusion cell writes its assessment when it reviews a draft", async () => {
    const t = draft();
    openDrawer(t);

    expect(
      within(await drawerOf(t)).getByText(
        "The Fusion cell writes its assessment, final attribution, and marking here when it reviews the report.",
      ),
    ).toBeInTheDocument();
  });

  it("says there is no written assessment yet once it was submitted", async () => {
    const t = report({ intel_assessment: "" });
    openDrawer(t);

    expect(within(await drawerOf(t)).getByText("No written assessment yet.")).toBeInTheDocument();
  });

  it("shows the assessment, the final attribution and the marking", async () => {
    const t = report({
      intel_assessment: "Consistent with INVOICE SPIDER's finance targeting.",
      attribution_by_role: "intel",
      attribution_confidence: "likely",
      attribution_rationale: "Same lure template and infrastructure.",
      tlp: "AMBER",
    });
    openDrawer(t);
    const zone = (await drawerOf(t)).querySelector<HTMLElement>(".intel-zone")!;

    expect(within(zone).getByText("Consistent with INVOICE SPIDER's finance targeting.")).toBeInTheDocument();
    expect(within(zone).getByText("Final attribution")).toBeInTheDocument();
    expect(within(zone).getByText("Same lure template and infrastructure.")).toBeInTheDocument();
    expect(within(zone).getByText("Marking")).toBeInTheDocument();
  });

  it("shows no final attribution while it is the team's", async () => {
    const t = report({ attribution_by_role: "team", tlp: "" });
    openDrawer(t);
    const zone = (await drawerOf(t)).querySelector<HTMLElement>(".intel-zone")!;

    expect(within(zone).queryByText("Final attribution")).not.toBeInTheDocument();
    expect(within(zone).queryByText("Marking")).not.toBeInTheDocument();
  });
});

describe("TTP drawer: versions", () => {
  it("loads the versions only when they are opened", async () => {
    const t = report();
    const { api } = openDrawer(t, { "GET /ttp-reports/:id/versions": versions });
    const d = await drawerOf(t);
    const toggle = within(d).getByRole("button", { name: /Versions sent to Management/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(api.called(`GET /ttp-reports/${t.id}/versions`)).toEqual([]);

    fireEvent.click(toggle);

    expect(await within(d).findByText(`v${version.number}`)).toBeInTheDocument();
    expect(within(d).getByText(version.state)).toHaveClass("badge-info");
    expect(within(d).getByText(version.change_note)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(within(d).queryByText(version.change_note)).not.toBeInTheDocument();
  });

  it("shows why a version came back or was recalled", async () => {
    const t = report();
    const back = [
      { ...version, id: "ver_r", number: 2, state: "returned", return_feedback: "Too technical", change_note: "" },
      { ...version, id: "ver_c", number: 3, state: "recalled", recall_reason: "Wrong actor" },
    ];
    openDrawer(t, { "GET /ttp-reports/:id/versions": back });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: /Versions sent to/ }));

    expect(await within(d).findByText("Returned: Too technical")).toBeInTheDocument();
    expect(within(d).getByText("Recalled: Wrong actor")).toBeInTheDocument();
  });

  it("downloads a version as a PDF", async () => {
    const save = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const t = report();
    const { api } = openDrawer(t, {
      "GET /ttp-reports/:id/versions": versions,
      "GET /versions/:id/export": "%PDF-1.7",
    });
    const d = await drawerOf(t);
    fireEvent.click(within(d).getByRole("button", { name: /Versions sent to/ }));

    fireEvent.click(await within(d).findByRole("button", { name: "PDF" }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(api.called(`GET /versions/${version.id}/export`)[0]!.query.get("format")).toBe("pdf");
  });

  it("says why a PDF could not be made", async () => {
    const t = report();
    openDrawer(t, {
      "GET /ttp-reports/:id/versions": versions,
      "GET /versions/:id/export": reply(500, { detail: "The PDF renderer is down" }),
    });
    const d = await drawerOf(t);
    fireEvent.click(within(d).getByRole("button", { name: /Versions sent to/ }));

    fireEvent.click(await within(d).findByRole("button", { name: "PDF" }));

    expect(await screen.findByText("The PDF renderer is down")).toBeInTheDocument();
  });

  it("says when no version was sent yet", async () => {
    const t = draft();
    openDrawer(t, { "GET /ttp-reports/:id/versions": [] });
    const d = await drawerOf(t);

    fireEvent.click(within(d).getByRole("button", { name: /Versions sent to/ }));

    expect(
      await within(d).findByText("None yet. The Fusion cell creates a version when it forwards the report."),
    ).toBeInTheDocument();
  });

  it("shows a load error, and tries again", async () => {
    const t = report();
    let fail = true;
    openDrawer(t, {
      "GET /ttp-reports/:id/versions": () => (fail ? reply(500, { detail: "Versions unavailable" }) : versions),
    });
    const d = await drawerOf(t);
    fireEvent.click(within(d).getByRole("button", { name: /Versions sent to/ }));
    expect(await within(d).findByText("Could not load the versions")).toBeInTheDocument();

    fail = false;
    fireEvent.click(within(d).getByRole("button", { name: "Try again" }));

    expect(await within(d).findByText(`v${version.number}`)).toBeInTheDocument();
  });
});

describe("TTP drawer: discussion", () => {
  const note = cards.find((c) => c.kind === "note")!;

  function comment(id: string, t: TTPReport, body: string): Card {
    return { ...(note as unknown as Card), id, body, chips: [], ttp_report_id: t.id };
  }

  it("lists the cards on the report; a click shows one on the board", async () => {
    const t = report();
    const c = comment("crd_c1", t, "Is FS-01 the only target?");
    const { ctx } = openDrawer(t, { "GET /investigations/:id/cards": [c, note] });
    const d = await drawerOf(t);

    fireEvent.click(await within(d).findByText("Is FS-01 the only target?"));

    expect(ctx.focusCard).toHaveBeenCalledWith(c.id);
    expect(within(d).queryByText(note.body)).not.toBeInTheDocument();
  });

  it("says who comments here when there is no discussion yet", async () => {
    const t = report();
    openDrawer(t);

    expect(
      await within(await drawerOf(t)).findByText(
        "Notes here stay with the report; the Fusion cell and Management comment here too.",
      ),
    ).toBeInTheDocument();
  });

  it("says why the discussion failed to load, not that there is none", async () => {
    const t = report();
    openDrawer(t, { "GET /investigations/:id/cards": reply(500, { detail: "Database unavailable" }) });
    const d = await drawerOf(t);

    const error = await within(d).findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the discussion");
    expect(error).toHaveTextContent("Database unavailable");
    expect(within(d).queryByText(/^Notes here stay with the report/)).not.toBeInTheDocument();
  });

  it("loads the discussion again on Try again", async () => {
    const t = report();
    const c = comment("crd_c1", t, "Is FS-01 the only target?");
    const { api } = openDrawer(t, { "GET /investigations/:id/cards": failOnce([c]) });
    const error = await within(await drawerOf(t)).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Is FS-01 the only target?")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/cards`)).toHaveLength(2);
  });

  it("posts a comment as a note on the report, with Ctrl+Enter or the button", async () => {
    const t = report();
    const { api } = openDrawer(t, { "POST /investigations/:id/cards": {} });
    const d = await drawerOf(t);
    const box = within(d).getByPlaceholderText(`Comment on ${t.key}… (Ctrl+Enter to post)`);
    expect(within(d).getByRole("button", { name: "Comment" })).toBeDisabled();

    fireEvent.change(box, { target: { value: "Is FS-01 the only target?" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(box).toHaveValue(""));
    fireEvent.change(box, { target: { value: "And the archive?" } });
    fireEvent.click(within(d).getByRole("button", { name: "Comment" }));

    await waitFor(() =>
      expect(api.called(`POST /investigations/${inv.id}/cards`).map((c) => c.body)).toEqual([
        { body: "Is FS-01 the only target?", kind: "note", ttp_report_id: t.id },
        { body: "And the archive?", kind: "note", ttp_report_id: t.id },
      ]),
    );
  });

  it("posts a comment once when Ctrl+Enter is pressed twice (regression KD-31)", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const t = report();
    const { api } = openDrawer(t, { "POST /investigations/:id/cards": async () => (await held, {}) });
    const box = within(await drawerOf(t)).getByPlaceholderText(/^Comment on/);
    fireEvent.change(box, { target: { value: "Is FS-01 the only target?" } });

    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    release();

    await waitFor(() => expect(box).toHaveValue(""));
    expect(api.called(`POST /investigations/${inv.id}/cards`)).toHaveLength(1);
  });

  it("posts nothing blank, and Enter alone doesn't post", async () => {
    const t = report();
    const { api } = openDrawer(t);
    const box = within(await drawerOf(t)).getByPlaceholderText(/^Comment on/);

    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    fireEvent.change(box, { target: { value: "draft" } });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(api.called(`POST /investigations/${inv.id}/cards`)).toEqual([]);
  });

  it("keeps the comment and says why it could not be posted", async () => {
    const t = report();
    openDrawer(t, { "POST /investigations/:id/cards": reply(409, { detail: "The board is closed" }) });
    const box = within(await drawerOf(t)).getByPlaceholderText(/^Comment on/);
    fireEvent.change(box, { target: { value: "Still there?" } });

    fireEvent.keyDown(box, { key: "Enter", metaKey: true });

    expect(await screen.findByText("The board is closed")).toBeInTheDocument();
    expect(box).toHaveValue("Still there?");
  });

  it("offers no comment box to those who can't post", async () => {
    const t = report();
    openDrawer(t, {}, { perms: closedPerms() });

    expect(within(await drawerOf(t)).queryByPlaceholderText(/^Comment on/)).not.toBeInTheDocument();
  });
});
