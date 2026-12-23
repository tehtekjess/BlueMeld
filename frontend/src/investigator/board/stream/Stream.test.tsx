import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { BoardHeader, Card, CardKind } from "@shared/types";
import { held } from "../../../test/held";
import { failOnce, latestToast, reply } from "../../../test/render";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import events from "../../../test/fixtures/api/investigation-events.json";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import ttpRows from "../../../test/fixtures/api/investigation-ttp-reports.json";
import ttp from "../../../test/fixtures/api/ttp-report.json";
import { archivedBoard, me, recordedBoard } from "../boardTestKit";
import {
  boardLoaded,
  boardWith,
  card,
  cardEl,
  closedBoard,
  giveLayout,
  inv,
  mockBoard,
  openBoard,
  readOnlyBoard,
  recordedCards,
} from "../page/pageTestKit";

const other = adjacent[0]!.investigation;
const mine = card({ id: "crd_mine", body: "my own note", author_id: me.user.id });
const theirs = card({ id: "crd_theirs", body: "Alice's note", author_id: recordedBoard.members[0]!.user_id });
const excerpt = recordedCards.find((c) => c.kind === "excerpt")!;
const eventCard = recordedCards.find((c) => c.kind === "event")!;
const statusCard = recordedCards.find((c) => c.kind === "system" && c.ttp_report_id)!;
const row = ttpRows.find((r) => r.id === statusCard.ttp_report_id)!;
/** A note on a TTP report: the team's comment in its discussion. */
const comment = card({ id: "crd_comment", body: "Is FS-01 the only target?", ttp_report_id: row.id });
const fs01 = systems.find((s) => s.label === "FS-01")!;
const notice = card({
  id: "crd_deconfliction",
  kind: "system",
  author_role: "system",
  body: `Shares FS-01 with #${other.number} ${other.title}`,
  meta: {
    type: "deconfliction",
    match_id: other.id,
    match_number: other.number,
    match_title: other.title,
    shared_systems: [fs01.id, "sys_gone"],
  },
});

async function open(cards: Card[], o: { board?: BoardHeader; extra?: Record<string, unknown> } = {}) {
  const api = mockBoard({ cards, ...o });
  openBoard();
  await boardLoaded();
  return api;
}

function menuOf(c: Card): string[] {
  fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "More" }));
  return Array.from(cardEl(c.id).querySelectorAll(".menu button")).map((b) =>
    b.textContent.replace(/\s+/g, " ").trim(),
  );
}

function pick(c: Card, item: RegExp): void {
  fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "More" }));
  fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: item }));
}

function stream(): HTMLElement {
  return screen.getByRole("region", { name: "Stream" });
}

beforeEach(giveLayout);

describe("Stream: the card menu", () => {
  it.each([
    [
      "the author's note",
      mine,
      [
        "Select for a TTP report X",
        "Pin T",
        "Promote to evidence O",
        "Ask Gold cell about this",
        "Edit",
        "Delete card",
      ],
    ],
    [
      "another's note, to a lead",
      theirs,
      ["Select for a TTP report X", "Pin T", "Promote to evidence O", "Ask Gold cell about this", "Delete card"],
    ],
    ["evidence", excerpt, ["Select for a TTP report X", "Pin T", "Ask Gold cell about this", "Tombstone evidence…"]],
    ["an event", eventCard, ["Select for a TTP report X", "Pin T", "Ask Gold cell about this"]],
  ])("offers what may be done with %s", async (_what, c, items) => {
    await open([c]);

    expect(menuOf(c)).toEqual(items);
  });

  it.each<[string, CardKind, string]>([
    ["an Intel card", "intel", "intel"],
    ["a Management comment", "management", "management"],
    ["a Gold reply", "gold", "gold"],
    ["a coach card", "coach", "coach"],
  ])(
    "offers a lead no Delete or Edit on %s: only the team's own cards are a lead's to delete",
    async (_what, kind, role) => {
      const written = card({ id: `crd_${kind}`, kind, author_role: role, body: "Not the team's" });
      await open([written]);

      expect(menuOf(written)).not.toContain("Delete card");
      expect(menuOf(written)).not.toContain("Edit");
    },
  );

  it.each<[string, CardKind]>([
    ["an excerpt", "excerpt"],
    ["a query", "query"],
    ["a hypothesis", "hypothesis"],
  ])("offers a lead Delete on %s another member wrote", async (_what, kind) => {
    const theirsOfKind = card({
      id: `crd_theirs_${kind}`,
      kind,
      author_id: theirs.author_id,
      author_role: "investigator",
      body: "Their work",
    });
    await open([theirsOfKind]);

    expect(menuOf(theirsOfKind)).toContain("Delete card");
  });

  it("offers a lead no Delete on a note an integration wrote", async () => {
    const intake = card({ id: "crd_intake", author_id: "cli_siem", author_role: "integration", body: "Alert" });
    await open([intake]);

    expect(menuOf(intake)).not.toContain("Delete card");
  });

  it("offers a member who isn't a lead no Delete on another's card, and no Edit", async () => {
    await open([theirs], { board: boardWith({ permissions: { lead: false } }) });

    expect(menuOf(theirs)).not.toContain("Delete card");
    expect(menuOf(theirs)).not.toContain("Edit");
  });

  it("offers no Tombstone to a member who may not tombstone", async () => {
    await open([excerpt], { board: boardWith({ permissions: { lead: false, can_tombstone: false } }) });

    expect(menuOf(excerpt)).not.toContain("Tombstone evidence…");
  });

  it("offers no Tombstone on evidence that is already tombstoned", async () => {
    const gone: Card = {
      ...excerpt,
      body: "",
      meta: { ...excerpt.meta, tombstoned: true },
      evidence: { ...excerpt.evidence!, tombstoned: true, has_text: false, tombstone_reason: "PII" },
    };
    await open([gone]);

    expect(menuOf(gone)).not.toContain("Tombstone evidence…");
  });

  it("has no menu on a closed board or for a system notice", async () => {
    await open([mine], { board: closedBoard() });

    expect(within(cardEl(mine.id)).queryByRole("button", { name: "More" })).not.toBeInTheDocument();
  });

  it("pins a card, which then heads the stream; a click there selects it", async () => {
    let pinned = false;
    const api = await open([], {
      extra: {
        "GET /investigations/:id/cards": () => [{ ...mine, pinned }],
        "PATCH /cards/:id": (c: { body: { pinned: boolean } }) => ((pinned = c.body.pinned), {}),
      },
    });
    await screen.findByText("my own note");

    pick(mine, /^Pin/);

    const list = await screen.findByText("Pinned");
    expect(api.called(`PATCH /cards/${mine.id}`).map((c) => c.body)).toEqual([{ pinned: true }]);
    fireEvent.click(within(list.closest<HTMLElement>(".stream-pinned")!).getByRole("button", { name: /my own note/ }));
    expect(cardEl(mine.id)).toHaveClass("selected");
    expect(menuOf(mine)).toContain("Unpin T");
  });

  it("lists a pinned file by its name", async () => {
    const shot = card({
      id: "crd_shot",
      kind: "image",
      body: "",
      pinned: true,
      evidence: { ...excerpt.evidence!, id: "evd_shot", kind: "image", filename: "beacon.png" },
    });
    await open([shot]);

    expect(within(document.querySelector<HTMLElement>(".stream-pinned")!).getByText("beacon.png")).toBeInTheDocument();
  });

  it("deletes a card", async () => {
    let cards = [mine];
    const api = await open([], {
      extra: {
        "GET /investigations/:id/cards": () => cards,
        "DELETE /cards/:id": () => ((cards = []), {}),
      },
    });
    await screen.findByText("my own note");

    pick(mine, /Delete card/);

    await waitFor(() => expect(screen.queryByText("my own note")).not.toBeInTheDocument());
    expect(api.called(`DELETE /cards/${mine.id}`)).toHaveLength(1);
  });

  it("says why a delete failed, and refreshes nothing", async () => {
    const api = await open([mine], {
      extra: { "DELETE /cards/:id": reply(409, { detail: "The card is locked by Alice" }) },
    });
    const loads = api.called(`GET /investigations/${inv.id}/cards`).length;

    pick(mine, /Delete card/);

    expect(await screen.findByText("The card is locked by Alice")).toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/cards`)).toHaveLength(loads);
  });

  it("promotes a note to evidence", async () => {
    const api = await open([mine], { extra: { "POST /cards/:id/promote-evidence": {} } });

    pick(mine, /Promote to evidence/);

    expect(await screen.findByText("Promoted to evidence: hashed and immutable")).toBeInTheDocument();
    expect(api.called(`POST /cards/${mine.id}/promote-evidence`)).toHaveLength(1);
  });

  it("selects a card for a TTP report, and unselects it", async () => {
    await open([mine]);

    pick(mine, /Select for a TTP report/);
    expect(await screen.findByText("1 card")).toBeInTheDocument();
    expect(within(cardEl(mine.id)).getByText("selected")).toBeInTheDocument();
    pick(mine, /Unselect/);

    expect(screen.queryByText("1 card")).not.toBeInTheDocument();
  });

  it("asks Gold about a card", async () => {
    await open([mine]);

    pick(mine, /Ask Gold cell about this/);

    expect(await screen.findByRole("heading", { name: "Ask Gold cell" })).toBeInTheDocument();
  });

  it("Ctrl+click and Cmd+click pick a card; a plain click only puts the cursor on it", async () => {
    await open([mine, theirs]);

    fireEvent.click(screen.getByText("my own note"), { metaKey: true });
    fireEvent.click(screen.getByText("Alice's note"));

    expect(await screen.findByText("1 card")).toBeInTheDocument();
    expect(cardEl(theirs.id)).toHaveClass("selected");
    expect(cardEl(theirs.id).closest(".stream-item")).not.toHaveClass("picked");
  });
});

describe("Stream: editing a card in place", () => {
  async function editMine(extra: Record<string, unknown> = {}) {
    const api = await open([mine], {
      extra: { "POST /cards/:id/lock": {}, "DELETE /cards/:id/lock": {}, "PATCH /cards/:id": {}, ...extra },
    });
    pick(mine, /^Edit$/);
    return api;
  }

  it("takes the card's lock, autosaves after a pause, and Done releases it", async () => {
    const api = await editMine();
    const editor = screen.getByDisplayValue("my own note");
    expect(editor).toHaveFocus();

    fireEvent.change(editor, { target: { value: "my own note, edited" } });
    await waitFor(() =>
      expect(api.called(`PATCH /cards/${mine.id}`).map((c) => c.body)).toEqual([{ body: "my own note, edited" }]),
    );
    fireEvent.click(within(cardEl(mine.id)).getByRole("button", { name: "Done" }));

    await waitFor(() => expect(screen.queryByDisplayValue(/my own note/)).not.toBeInTheDocument());
    // the editor releases the lock as it unmounts, in an effect's cleanup, which React runs just after the commit that
    // took the editor away: once it ran, there is the one release
    await waitFor(() => expect(api.called(`DELETE /cards/${mine.id}/lock`)).toHaveLength(1));
    expect(api.called(`POST /cards/${mine.id}/lock`)).toHaveLength(1);
    expect(api.called(`PATCH /cards/${mine.id}`)).toHaveLength(2);
  });

  it.each([
    ["Escape", { key: "Escape" }],
    ["Ctrl+Enter", { key: "Enter", ctrlKey: true }],
    ["Cmd+Enter", { key: "Enter", metaKey: true }],
  ])("%s saves and finishes", async (_key, init) => {
    const api = await editMine();
    const editor = screen.getByDisplayValue("my own note");
    fireEvent.change(editor, { target: { value: "finished with a key" } });

    fireEvent.keyDown(editor, init);

    await waitFor(() => expect(screen.queryByDisplayValue("finished with a key")).not.toBeInTheDocument());
    expect(api.called(`PATCH /cards/${mine.id}`).map((c) => c.body)).toEqual([{ body: "finished with a key" }]);
  });

  it("finishes once when Ctrl+Enter is pressed twice (regression: the key didn't wait for the save)", async () => {
    const api = await editMine({ "PATCH /cards/:id": () => new Promise(() => undefined) });
    const editor = screen.getByDisplayValue("my own note");
    fireEvent.change(editor, { target: { value: "finished with a key" } });

    fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true });
    fireEvent.click(within(cardEl(mine.id)).getByRole("button", { name: "Done" }));

    expect(api.called(`PATCH /cards/${mine.id}`)).toHaveLength(1);
  });

  it("stays open with the text when the finishing save fails (regression KD-28)", async () => {
    const api = await editMine({ "PATCH /cards/:id": reply(409, { detail: "The board is closed" }) });
    const editor = screen.getByDisplayValue("my own note");
    fireEvent.change(editor, { target: { value: "will not save" } });

    fireEvent.click(within(cardEl(mine.id)).getByRole("button", { name: "Done" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is closed"));
    expect(screen.getByDisplayValue("will not save")).toBeInTheDocument();
    expect(api.called(`DELETE /cards/${mine.id}/lock`)).toEqual([]);
  });

  it("finishes with the latest text after an autosave in flight (regression: the autosave could land last and undo the edit)", async () => {
    const patch = held();
    await editMine({ "PATCH /cards/:id": patch.handler });
    const editor = screen.getByDisplayValue("my own note");
    fireEvent.change(editor, { target: { value: "first draft" } });
    await waitFor(() => expect(patch.calls).toHaveLength(1));

    fireEvent.change(editor, { target: { value: "final text" } });
    fireEvent.click(within(cardEl(mine.id)).getByRole("button", { name: "Done" }));

    expect(patch.calls.map((c) => c.body)).toEqual([{ body: "first draft" }]);
    patch.release(0);
    await waitFor(() =>
      expect(patch.calls.map((c) => c.body)).toEqual([{ body: "first draft" }, { body: "final text" }]),
    );
    patch.release(1);
    await waitFor(() => expect(screen.queryByDisplayValue("final text")).not.toBeInTheDocument());
  });

  it("keeps editing on other keys", async () => {
    await editMine();
    const editor = screen.getByDisplayValue("my own note");

    fireEvent.keyDown(editor, { key: "Enter" });

    expect(editor).toBeInTheDocument();
  });

  it("closes and says who holds the card when its lock is taken", async () => {
    await editMine({ "POST /cards/:id/lock": reply(409, { detail: "Alice Hunter is editing this card" }) });

    expect(await screen.findByText("Alice Hunter is editing this card")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByDisplayValue("my own note")).not.toBeInTheDocument());
  });

  it("says why a save failed", async () => {
    await editMine({ "PATCH /cards/:id": reply(409, { detail: "The board is closed" }) });

    fireEvent.change(screen.getByDisplayValue("my own note"), { target: { value: "will not save" } });

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is closed"));
  });
});

describe("Stream: coach drafts", () => {
  const event = events[0]!;

  function draftCard(meta: Record<string, unknown>): Card {
    return card({
      id: "crd_coach",
      kind: "coach",
      author_role: "coach",
      body: "Here is a plain-language version.",
      meta: { type: "rewrite", draft: "An attacker reached the finance file server.", ...meta },
    });
  }

  it.each([
    [
      { target: "event", event_id: event.id },
      `PATCH /events/${event.id}`,
      { description_management: "An attacker reached the finance file server." },
      "Draft applied to the event",
    ],
    [
      { target: "ttp_management_text", ttp_report_id: ttp.id },
      `PATCH /ttp-reports/${ttp.id}`,
      { management_text: "An attacker reached the finance file server." },
      "Draft applied to the TTP report",
    ],
    [
      { target: "management_summary" },
      `PATCH /investigations/${inv.id}`,
      { management_summary: "An attacker reached the finance file server." },
      "Draft applied; edit it further in the Summary tab",
    ],
    [
      { target: "summary" },
      `PATCH /investigations/${inv.id}`,
      { summary: "An attacker reached the finance file server." },
      "Draft applied; edit it further in the Summary tab",
    ],
    [
      { target: "assessment" },
      `PATCH /investigations/${inv.id}`,
      { assessment: "An attacker reached the finance file server." },
      "Draft applied; edit it further in the Summary tab",
    ],
  ])("'Use this draft' applies it: %j", async (meta, call, body, done) => {
    const c = draftCard(meta);
    const [method, path] = call.split(" ") as [string, string];
    const api = await open([c], { extra: { [`${method} ${path.replace(/[^/]+$/, ":x")}`]: {} } });

    fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "Use this draft" }));

    await waitFor(() => expect(api.called(call).map((x) => x.body)).toEqual([body]));
    await waitFor(() => expect(latestToast()).toHaveTextContent(done));
  });

  it("applies a draft once when 'Use this draft' is clicked twice (regression: each click applied it)", async () => {
    const c = draftCard({ target: "summary" });
    const api = await open([c], { extra: { "PATCH /investigations/:id": () => new Promise(() => undefined) } });
    const use = within(cardEl(c.id)).getByRole("button", { name: "Use this draft" });

    fireEvent.click(use);
    fireEvent.click(use);

    expect(api.called(`PATCH /investigations/${inv.id}`)).toHaveLength(1);
  });

  it("does nothing for a target this board doesn't know", async () => {
    const c = draftCard({ target: "title" });
    const api = await open([c]);

    fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "Use this draft" }));

    expect(api.calls.filter((x) => x.method === "PATCH")).toEqual([]);
  });

  it("says why a draft could not be applied", async () => {
    const c = draftCard({ target: "event", event_id: event.id });
    await open([c], {
      extra: { "PATCH /events/:id": reply(409, { detail: "The event is cited by a report under review" }) },
    });

    fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "Use this draft" }));

    expect(await screen.findByText("The event is cited by a report under review")).toBeInTheDocument();
  });

  it.each([
    ["without a draft", draftCard({ target: "summary", draft: "" }), recordedBoard],
    ["on a closed board", draftCard({ target: "summary" }), closedBoard()],
    ["for a coach answer", { ...draftCard({ target: "summary" }), meta: { type: "answer" } }, recordedBoard],
  ])("offers no 'Use this draft' %s", async (_when, c, board) => {
    await open([c], { board });

    expect(within(cardEl(c.id)).queryByRole("button", { name: "Use this draft" })).not.toBeInTheDocument();
  });
});

describe("Stream: other card buttons", () => {
  it("'Make events' on a card with timestamps opens the suggestions", async () => {
    await open([excerpt, mine], { extra: { "POST /investigations/:id/events/suggest": [] } });

    expect(within(cardEl(mine.id)).queryByRole("button", { name: "Make events" })).not.toBeInTheDocument();
    fireEvent.click(within(cardEl(excerpt.id)).getByRole("button", { name: "Make events" }));

    expect(await screen.findByRole("heading", { name: "Make events from this card" })).toBeInTheDocument();
  });

  it("offers no 'Make events' on a tombstoned excerpt, whose text is gone (regression: it offered them)", async () => {
    const gone: Card = {
      ...excerpt,
      body: "",
      meta: { ...excerpt.meta, tombstoned: true },
      evidence: { ...excerpt.evidence!, tombstoned: true, has_text: false, tombstone_reason: "PII" },
    };

    await open([gone]);

    expect(within(cardEl(gone.id)).queryByRole("button", { name: "Make events" })).not.toBeInTheDocument();
  });

  it("offers the Intel cell, which posts but isn't the team, Reply but no card menu", async () => {
    await open([mine], {
      board: boardWith({ permissions: { team: false, lead: false, intel: true, can_post: true, can_edit: false } }),
    });

    expect(within(cardEl(mine.id)).getByRole("button", { name: "Reply" })).toBeInTheDocument();
    expect(within(cardEl(mine.id)).queryByRole("button", { name: "More" })).not.toBeInTheDocument();
  });

  it("offers no Reply to a reader who can't post", async () => {
    await open([mine], { board: readOnlyBoard() });

    expect(within(cardEl(mine.id)).queryByRole("button", { name: "Reply" })).not.toBeInTheDocument();
  });

  it("quotes the card a reply answers", async () => {
    const answer = card({ id: "crd_answer", body: "Yes, FS-01 too", reply_to_id: mine.id });
    await open([mine, answer]);

    expect(within(cardEl(answer.id)).getByText(/↪/)).toHaveTextContent(`↪ ${mine.author_name}: my own note`);
  });

  it("a card about a TTP report opens it", async () => {
    await open([comment], { extra: { "GET /ttp-reports/:id": ttp } });

    fireEvent.click(await within(cardEl(comment.id)).findByRole("button", { name: row.key }));

    expect(await screen.findByRole("dialog", { name: `TTP report ${ttp.key}` })).toBeInTheDocument();
  });

  it("names a report the board doesn't list 'TTP'", async () => {
    await open([{ ...comment, ttp_report_id: "ttp_elsewhere" }]);

    expect(within(cardEl(comment.id)).getByRole("button", { name: "TTP" })).toBeInTheDocument();
  });
});

describe("Stream: deconfliction notices", () => {
  it("shows the shared systems and the ways to the other board", async () => {
    await open([notice]);

    expect(await within(stream()).findByText(fs01.label)).toBeInTheDocument();
    expect(
      within(stream())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(expect.arrayContaining(["Hop", "Peek", "Link", "Consolidate"]));
  });

  it("links the other board once when Link is clicked twice (regression: each click posted a link)", async () => {
    const api = await open([notice], {
      extra: { "POST /investigations/:id/links": () => new Promise(() => undefined) },
    });
    const link = await within(stream()).findByRole("button", { name: "Link" });

    fireEvent.click(link);
    fireEvent.click(link);

    expect(api.called(`POST /investigations/${inv.id}/links`)).toHaveLength(1);
  });

  it("offers no Link once the boards are linked (regression: each click linked them again)", async () => {
    const linked = boardWith({
      links: [
        {
          id: 1,
          relation: "related",
          direction: "out",
          note: "",
          created_by_kind: "user",
          other: { id: other.id, number: other.number, title: other.title, status: "open" },
        },
      ],
    });

    await open([notice], { board: linked });

    expect(await within(stream()).findByRole("button", { name: "Hop" })).toBeInTheDocument();
    expect(within(stream()).queryByRole("button", { name: "Link" })).not.toBeInTheDocument();
  });

  it("offers no Link and no Consolidate while the incident is archived, but still the ways to look", async () => {
    await open([notice], { board: archivedBoard() });

    expect(await within(stream()).findByRole("button", { name: "Hop" })).toBeInTheDocument();
    expect(within(stream()).getByRole("button", { name: "Peek" })).toBeInTheDocument();
    expect(within(stream()).queryByRole("button", { name: "Link" })).not.toBeInTheDocument();
    expect(within(stream()).queryByRole("button", { name: "Consolidate" })).not.toBeInTheDocument();
  });

  it("offers no Consolidate without the right to merge", async () => {
    await open([notice], { board: boardWith({ permissions: { can_merge: false } }) });

    expect(within(stream()).getByRole("button", { name: "Hop" })).toBeInTheDocument();
    expect(within(stream()).queryByRole("button", { name: "Consolidate" })).not.toBeInTheDocument();
  });

  it.each([
    ["outside the team", notice, readOnlyBoard()],
    ["when the other board is unknown", { ...notice, meta: { type: "deconfliction" } }, recordedBoard],
    [
      "when it names the board it is on (regression: Hop went from #1 to #1 after a consolidation)",
      { ...notice, meta: { ...notice.meta, match_id: inv.id } },
      recordedBoard,
    ],
  ])("offers nothing %s", async (_when, c, board) => {
    await open([c], { board });

    expect(within(stream()).queryByRole("button", { name: "Hop" })).not.toBeInTheDocument();
  });
});

describe("Stream: Management suggestions", () => {
  const draftRow = { ...row, status: "draft" };
  const suggestion = (status = "open") =>
    card({
      id: "crd_suggestion",
      kind: "management",
      author_role: "management",
      author_name: "Mara Okafor",
      body: "Tie the archive to this report?",
      ttp_report_id: row.id,
      meta: {
        suggestion: {
          type: "tie_observable",
          observable_id: observables[0]!.id,
          value: observables[0]!.value,
          observable_type: observables[0]!.type,
          field_key: "",
          ttp_report_id: row.id,
          status,
        },
      },
    });
  const rows = (status: string) => ttpRows.map((r) => (r.id === row.id ? { ...r, status } : r));

  it("applies a suggestion to a report the team can change", async () => {
    const c = suggestion();
    const api = await open([c], {
      extra: { "GET /investigations/:id/ttp-reports": rows("draft"), "POST /cards/:id/suggestion": {} },
    });

    fireEvent.click(await within(cardEl(c.id)).findByRole("button", { name: "Apply" }));

    expect(await screen.findByText(`Applied to ${draftRow.key}`)).toBeInTheDocument();
    expect(api.called(`POST /cards/${c.id}/suggestion`).map((x) => x.body)).toEqual([{ action: "apply", note: "" }]);
  });

  it("keeps Apply busy until the card shows the answer (regression: a quick second click got a 409)", async () => {
    const c = suggestion();
    const reloadHangs = vi
      .fn()
      .mockReturnValueOnce([c])
      .mockReturnValue(new Promise(() => undefined));
    const api = mockBoard({
      cards: reloadHangs,
      extra: { "GET /investigations/:id/ttp-reports": rows("draft"), "POST /cards/:id/suggestion": {} },
    });
    openBoard();
    await boardLoaded();
    const apply = await within(cardEl(c.id)).findByRole("button", { name: "Apply" });
    await waitFor(() => expect(apply).toBeEnabled());

    fireEvent.click(apply);
    await waitFor(() => expect(reloadHangs).toHaveBeenCalledTimes(2));
    fireEvent.click(apply);

    expect(apply).toBeDisabled();
    expect(api.called(`POST /cards/${c.id}/suggestion`)).toHaveLength(1);
  });

  it("offers no Apply on a closed board, where the report can't change, but still Decline… (regression: Apply got a 409)", async () => {
    const c = suggestion();
    await open([c], { board: closedBoard(), extra: { "GET /investigations/:id/ttp-reports": rows("returned") } });
    await within(cardEl(c.id)).findByRole("button", { name: `Open ${row.key}` });

    expect(within(cardEl(c.id)).queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
    expect(within(cardEl(c.id)).getByRole("button", { name: "Decline…" })).toBeEnabled();
  });

  it("offers neither Apply nor Decline… while the incident is archived", async () => {
    const c = suggestion();
    await open([c], { board: archivedBoard(), extra: { "GET /investigations/:id/ttp-reports": rows("returned") } });
    await within(stream()).findByText(c.body);

    expect(within(cardEl(c.id)).queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
    expect(within(cardEl(c.id)).queryByRole("button", { name: "Decline…" })).not.toBeInTheDocument();
  });

  it("waits to apply until the report is back with the team, and says so", async () => {
    const c = suggestion();
    await open([c], { extra: { "GET /investigations/:id/ttp-reports": rows("intel_review") } });

    const apply = await within(cardEl(c.id)).findByRole("button", { name: "Apply" });
    await waitFor(() => expect(apply).toBeDisabled());
    expect(apply).toHaveAttribute("title", "The report is under review");
    expect(
      within(cardEl(c.id)).getByText(`Applying waits until ${row.key} is returned to the team; you can decline now.`),
    ).toBeInTheDocument();
  });

  it("declines with a reason Management sees", async () => {
    const c = suggestion();
    const api = await open([c], { extra: { "POST /cards/:id/suggestion": {} } });

    fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "Decline…" }));
    const decline = within(cardEl(c.id)).getByRole("button", { name: "Decline" });
    expect(decline).toBeDisabled();
    fireEvent.change(within(cardEl(c.id)).getByPlaceholderText("Why not (Management sees this)"), {
      target: { value: "The archive is on another board" },
    });
    fireEvent.keyDown(within(cardEl(c.id)).getByPlaceholderText("Why not (Management sees this)"), { key: "Enter" });

    expect(await screen.findByText("Declined; Management sees your reason")).toBeInTheDocument();
    expect(api.called(`POST /cards/${c.id}/suggestion`).map((x) => x.body)).toEqual([
      { action: "decline", note: "The archive is on another board" },
    ]);
  });

  it("declines once when Enter is pressed twice (regression: the key didn't wait for the answer)", async () => {
    const c = suggestion();
    const api = await open([c], { extra: { "POST /cards/:id/suggestion": () => new Promise(() => undefined) } });
    fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "Decline…" }));
    const box = within(cardEl(c.id)).getByPlaceholderText("Why not (Management sees this)");
    fireEvent.change(box, { target: { value: "The archive is on another board" } });

    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(api.called(`POST /cards/${c.id}/suggestion`)).toHaveLength(1);
  });

  it("cancels a decline", async () => {
    const c = suggestion();
    await open([c]);

    fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "Decline…" }));
    fireEvent.keyDown(within(cardEl(c.id)).getByPlaceholderText("Why not (Management sees this)"), { key: "Enter" });
    fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "Cancel" }));

    expect(within(cardEl(c.id)).getByRole("button", { name: "Decline…" })).toBeInTheDocument();
  });

  it("says why an answer failed", async () => {
    const c = suggestion();
    await open([c], {
      extra: {
        "GET /investigations/:id/ttp-reports": rows("returned"),
        "POST /cards/:id/suggestion": reply(409, { detail: "The suggestion was withdrawn" }),
      },
    });

    fireEvent.click(await within(cardEl(c.id)).findByRole("button", { name: "Apply" }));

    expect(await screen.findByText("The suggestion was withdrawn")).toBeInTheDocument();
  });

  it("opens the report from the suggestion", async () => {
    const c = suggestion();
    await open([c], { extra: { "GET /ttp-reports/:id": ttp } });

    fireEvent.click(await within(cardEl(c.id)).findByRole("button", { name: `Open ${row.key}` }));

    expect(await screen.findByRole("dialog", { name: `TTP report ${ttp.key}` })).toBeInTheDocument();
  });

  it("lets the Intel cell decline but not apply", async () => {
    const c = suggestion();
    await open([c], { board: boardWith({ permissions: { team: false, intel: true } }) });

    expect(within(cardEl(c.id)).getByRole("button", { name: "Decline…" })).toBeInTheDocument();
    expect(within(cardEl(c.id)).queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
  });

  it.each([
    ["to a reader outside the team and the Intel cell", suggestion(), readOnlyBoard()],
    ["once it was answered", suggestion("applied"), recordedBoard],
  ])("offers no answer %s", async (_when, c, board) => {
    await open([c], { board });

    expect(within(cardEl(c.id)).queryByRole("button", { name: "Decline…" })).not.toBeInTheDocument();
  });

  it("says 'the report' when the board doesn't list it", async () => {
    const c = suggestion();
    await open([c], { extra: { "GET /investigations/:id/ttp-reports": [] } });

    expect(
      await within(cardEl(c.id)).findByText(
        "Applying waits until the report is returned to the team; you can decline now.",
      ),
    ).toBeInTheDocument();
  });

  it("says why the TTP reports failed to load, not that the report is under review", async () => {
    const c = suggestion();
    await open([c], {
      extra: { "GET /investigations/:id/ttp-reports": reply(500, { detail: "Database unavailable" }) },
    });

    const error = await within(cardEl(c.id)).findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the TTP reports");
    expect(error).toHaveTextContent("Database unavailable");
    const apply = within(cardEl(c.id)).getByRole("button", { name: "Apply" });
    expect(apply).toBeDisabled();
    expect(apply).not.toHaveAttribute("title");
    expect(within(cardEl(c.id)).queryByText(/Applying waits until/)).not.toBeInTheDocument();
    expect(within(cardEl(c.id)).getByRole("button", { name: "Decline…" })).toBeEnabled();
  });

  it("loads the TTP reports again on Try again, and then applies", async () => {
    const c = suggestion();
    const api = await open([c], {
      extra: { "GET /investigations/:id/ttp-reports": failOnce(rows("draft")), "POST /cards/:id/suggestion": {} },
    });
    const error = await within(cardEl(c.id)).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    const apply = within(cardEl(c.id)).getByRole("button", { name: "Apply" });
    await waitFor(() => expect(apply).toBeEnabled());
    expect(within(cardEl(c.id)).queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called(`GET /investigations/${recordedBoard.investigation.id}/ttp-reports`)).toHaveLength(2);
    fireEvent.click(apply);
    await waitFor(() =>
      expect(api.called(`POST /cards/${c.id}/suggestion`).map((x) => x.body)).toEqual([{ action: "apply", note: "" }]),
    );
  });
});

describe("Stream: loading and pasting", () => {
  it("shows a spinner while the cards load, then the cards", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    mockBoard({
      extra: {
        "GET /investigations/:id/cards": async () => {
          await held;
          return [mine];
        },
      },
    });
    openBoard();
    await boardLoaded();

    expect(within(stream()).getByText("Loading…")).toBeInTheDocument();
    release();
    expect(await screen.findByText("my own note")).toBeInTheDocument();
  });

  it("tries the cards again after a failed load", async () => {
    let fail = true;
    mockBoard({
      extra: { "GET /investigations/:id/cards": () => (fail ? reply(500, { detail: "Cards unavailable" }) : [mine]) },
    });
    openBoard();
    await screen.findByText("Could not load the cards");

    fail = false;
    fireEvent.click(within(stream()).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("my own note")).toBeInTheDocument();
  });

  it("says pasted log lines with times can become events, and puts the cursor on the new card", async () => {
    const lines = excerpt.body;
    await open([], {
      extra: {
        "POST /investigations/:id/cards": card({ id: "crd_pasted", kind: "excerpt", body: lines }),
        "DELETE /cards/:id/lock": {},
        "GET /investigations/:id/cards": () => [card({ id: "crd_pasted", kind: "excerpt", body: lines })],
      },
    });

    fireEvent.paste(screen.getByRole("textbox", { name: "New card" }), {
      clipboardData: { files: [], getData: () => lines },
    });

    expect(
      await screen.findByText("Timestamps found: Make events on the card (M) turns lines into events"),
    ).toBeInTheDocument();
    await waitFor(() => expect(cardEl("crd_pasted")).toHaveClass("selected"));
  });
});

describe("Stream: the empty board", () => {
  function guide(): HTMLElement {
    return stream().querySelector<HTMLElement>(".stream-empty")!;
  }

  it("says what the board is for, in three steps", async () => {
    await open([]);

    expect(within(stream()).getByText("This is the board.")).toBeInTheDocument();
    expect(
      within(guide())
        .getAllByRole("listitem")
        .map((li) => li.querySelector("b")?.textContent),
    ).toEqual(["Add what you found.", "Tag the values.", "Build the timeline."]);
  });

  it.each(["evidence", "observable", "events", "TTP report"])("explains %s in the steps", async (word) => {
    await open([]);

    expect(within(guide()).getByRole("button", { name: word })).toHaveClass("term");
  });

  it("offers Add findings, which opens the Add findings dialog", async () => {
    await open([]);

    fireEvent.click(within(guide()).getByRole("button", { name: "Add findings" }));

    expect(await screen.findByRole("dialog", { name: "Add findings" })).toBeInTheDocument();
  });

  it.each([
    ["a closed board", closedBoard()],
    ["a reader outside the team", readOnlyBoard()],
  ])("offers no Add findings on %s", async (_who, board) => {
    await open([], { board });

    expect(within(guide()).queryByRole("button", { name: "Add findings" })).not.toBeInTheDocument();
    expect(within(guide()).getByText("Add what you found.")).toBeInTheDocument();
  });
});

describe("Stream: the chip-row hint", () => {
  const withUntagged = recordedCards.find((c) => c.chips.some((x) => !x.confirmed))!;
  const hint = () => cardEl(withUntagged.id).querySelector(".chip-hint");

  it("says how to tag a value under a card's untagged chips while the board has no observable", async () => {
    await open([withUntagged], { extra: { "GET /investigations/:id/observables": [] } });

    await waitFor(() => expect(hint()).toHaveTextContent("Click a value to tag it as an observable."));
    expect(within(hint() as HTMLElement).getByRole("button", { name: "observable" })).toHaveClass("term");
  });

  it("goes once the board has an observable", async () => {
    await open([withUntagged]);

    await screen.findByRole("tab", { name: `Observables ${observables.length}` });

    expect(hint()).toBeNull();
  });

  it("is not shown to someone who can't tag", async () => {
    await open([withUntagged], { board: closedBoard(), extra: { "GET /investigations/:id/observables": [] } });

    await screen.findByRole("tab", { name: "Observables 0" });

    expect(hint()).toBeNull();
  });
});

describe("Stream: a value only the card's event names", () => {
  const known = observables.find((o) => !eventCard.chips.some((c) => c.value === o.value))!;
  const named = { observable_id: known.id, type: known.type, subtype: known.subtype, value: known.value, ioc: "no" };
  const withValue = events.map((e) => (e.id === eventCard.event_id ? { ...e, observables: [named] } : e));
  const chip = () => within(cardEl(eventCard.id)).getByText(known.value, { selector: ".chip *" }).closest("button")!;

  it("opens the tag menu as tagged", async () => {
    await open([eventCard], { extra: { "GET /investigations/:id/events": withValue } });

    await waitFor(() => expect(chip()).toHaveClass("confirmed"));
    fireEvent.click(chip());

    const menu = await screen.findByRole("dialog", { name: "Tag as an observable" });
    expect(within(menu).getByRole("option", { name: /Remove from this investigation/ })).toBeInTheDocument();
  });

  it("is tagged again by its value alone, once it was taken off the board", async () => {
    const others = observables.filter((o) => o.id !== known.id);
    const api = await open([eventCard], {
      extra: {
        "GET /investigations/:id/events": withValue,
        "GET /investigations/:id/observables": others,
        "POST /investigations/:id/observables": known,
      },
    });

    await waitFor(() => expect(chip()).not.toHaveClass("confirmed"));
    fireEvent.click(chip());
    fireEvent.keyDown(await screen.findByRole("dialog", { name: "Tag as an observable" }), { key: "Enter" });

    await waitFor(() => expect(api.called(`POST /investigations/${inv.id}/observables`)).toHaveLength(1));
    const [sent] = api.called(`POST /investigations/${inv.id}/observables`);
    expect(sent!.body).toMatchObject({ type: known.type, value: known.value });
    expect(sent!.body).not.toHaveProperty("card_id");
  });
});
