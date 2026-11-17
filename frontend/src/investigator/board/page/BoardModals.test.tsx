import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Card, TTPReport } from "@shared/types";
import { reply } from "../../../test/render";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import actionRequests from "../../../test/fixtures/api/investigation-action-requests.json";
import actionTypes from "../../../test/fixtures/api/action-types.json";
import events from "../../../test/fixtures/api/investigation-events.json";
import investigations from "../../../test/fixtures/api/workspace-investigations.json";
import peek from "../../../test/fixtures/api/investigation-peek.json";
import recordedTtp from "../../../test/fixtures/api/ttp-report.json";
import { me } from "../boardTestKit";
import { FILE_ACCEPT } from "../constants";
import {
  BOARD_URL,
  boardLoaded,
  boardWith,
  card,
  cardEl,
  closedBoard,
  giveLayout,
  inv,
  mockBoard,
  openBoard,
  recordedCards,
} from "./pageTestKit";

const other = adjacent[0]!.investigation;
const mine = card({ id: "crd_mine", body: "my own note", author_id: me.user.id });
const excerpts = recordedCards.filter((c) => c.kind === "excerpt");
const excerpt = excerpts[0]!;
const eventCard = recordedCards.find((c) => c.kind === "event" && c.event_id)!;
const notice = card({
  id: "crd_deconfliction",
  kind: "system",
  author_role: "system",
  body: `Shares a system with #${other.number} ${other.title}`,
  meta: { type: "deconfliction", match_id: other.id, match_number: other.number, match_title: other.title },
});
/** The recorded report as an editable draft of this board. */
const draft = {
  ...(recordedTtp as unknown as TTPReport),
  raw_status: "draft",
  status: "draft",
  editable: true,
  under_review: false,
} as TTPReport;

/**
 * How long a new report's drawer may take to open. Creating it reloads the board's nine queries, the board draws itself
 * again, and then the drawer loads the report and draws. The mocked API answers at once, so all of it is rendering, with
 * no race to wait out: the whole test takes about 0.16 s on its own and 0.4 s with coverage on (measured), but a
 * coverage run that keeps every core busy has stretched this one wait past the default second. The wait is still for
 * the drawer itself.
 */
const NEW_REPORT_OPENS_MS = 2000;

const DIALOG_ROUTES = {
  "GET /investigations/:id/adjacent": adjacent,
  "GET /action-types": actionTypes,
  "GET /workspaces/:ws/investigations": investigations,
  "GET /investigations/:id/technique-hints": [],
  "POST /investigations/:id/events/suggest": [],
};

async function openWith(cards: Card[], o: Parameters<typeof mockBoard>[0] = {}, url = BOARD_URL) {
  const api = mockBoard({ cards, ...o, extra: { ...DIALOG_ROUTES, ...o.extra } });
  openBoard(url);
  await boardLoaded(o.board ? undefined : inv.title);
  return api;
}

function dialogTitle(): string | null {
  return document.querySelector(".modal-head h2")?.textContent ?? null;
}

function quickBar(): HTMLElement {
  return screen.getByRole("navigation", { name: "Quick actions" });
}

function sidePane(): HTMLElement {
  return screen.getByRole("complementary", { name: "Investigation details" });
}

function stream(): HTMLElement {
  return screen.getByRole("region", { name: "Stream" });
}

function selectBar(): HTMLElement {
  return screen.getByText("2 cards").closest<HTMLElement>(".select-bar")!;
}

function cardMenu(c: Card): void {
  fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "More" }));
}

beforeEach(giveLayout);

describe("Quick bar", () => {
  it.each([
    ["Event", "New event"],
    ["Adjacent (1)", "Adjacent investigations (1)"],
    ["Hypothesis", "Change the hypothesis"],
    ["@coach", "@coach"],
    ["Ask Gold cell", "Ask Gold cell"],
    ["Request action", "Request action"],
    ["Link investigation", "Link another investigation"],
    ["Report as TTP", "Report as TTP"],
  ])("%s opens %s", async (button, title) => {
    await openWith([mine]);

    fireEvent.click(within(quickBar()).getByRole("button", { name: button }));

    await waitFor(() => expect(dialogTitle()).toBe(title));
  });

  it("Note or paste puts the cursor in the composer", async () => {
    await openWith([mine]);

    fireEvent.click(within(quickBar()).getByRole("button", { name: "Note or paste" }));

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "New card" })));
  });

  it("Screenshot or file opens the file picker", async () => {
    await openWith([mine]);

    fireEvent.click(within(quickBar()).getByRole("button", { name: "Screenshot or file" }));

    expect(document.querySelector<HTMLInputElement>('input[type="file"]')!.accept).toBe(FILE_ACCEPT);
  });

  it("Tag selection asks for a value when nothing is selected", async () => {
    await openWith([mine]);

    fireEvent.click(within(quickBar()).getByRole("button", { name: "Tag selection" }));

    expect(await screen.findByRole("textbox", { name: "Value" })).toBeInTheDocument();
  });

  it("names Gold with the organization's label, or 'Gold' without one", async () => {
    await openWith([mine], { board: boardWith({ labels: { ...boardWith().labels, gold: "" } }) });

    expect(within(quickBar()).getByRole("button", { name: "Ask Gold" })).toBeEnabled();
  });

  it("on a closed board, enables only what still works", async () => {
    await openWith([mine], { board: closedBoard() });

    const enabled = within(quickBar())
      .getAllByRole("button")
      .filter((b) => !(b as HTMLButtonElement).disabled)
      .map((b) => b.getAttribute("aria-label"));

    expect(enabled).toEqual([`Adjacent (${boardWith().adjacent_count})`, "Link investigation"]);
  });
});

describe("Board dialogs", () => {
  it("tombstones a card's evidence, with a reason for the audit log", async () => {
    const api = await openWith([excerpt], { extra: { "POST /evidence/:id/tombstone": {} } });
    cardMenu(excerpt);
    fireEvent.click(screen.getByRole("button", { name: /Tombstone evidence/ }));

    expect(dialogTitle()).toBe("Tombstone this evidence?");
    expect(screen.getByText(`${excerpt.evidence!.sha256.slice(0, 16)}…`)).toBeInTheDocument();
    const confirm = within(document.querySelector<HTMLElement>(".modal")!).getByRole("button", { name: "Tombstone" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("Reason (recorded in the audit log)"), {
      target: { value: "Contains a customer's personal data" },
    });
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(api.called(`POST /evidence/${excerpt.evidence!.id}/tombstone`).map((c) => c.body)).toEqual([
        { reason: "Contains a customer's personal data" },
      ]),
    );
    await waitFor(() => expect(dialogTitle()).toBeNull());
  });

  it("keeps the tombstone dialog open when legal hold refuses it", async () => {
    await openWith([excerpt], {
      extra: { "POST /evidence/:id/tombstone": reply(409, { detail: "The board is under legal hold" }) },
    });
    cardMenu(excerpt);
    fireEvent.click(screen.getByRole("button", { name: /Tombstone evidence/ }));
    fireEvent.change(screen.getByPlaceholderText("Reason (recorded in the audit log)"), { target: { value: "x" } });

    fireEvent.click(within(document.querySelector<HTMLElement>(".modal")!).getByRole("button", { name: "Tombstone" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The board is under legal hold");
    expect(dialogTitle()).toBe("Tombstone this evidence?");
  });

  describe("the event form's coach draft", () => {
    const coachOn = boardWith({ coach: { enabled: true, paused: false, mode: "training" } });

    async function editFirstEvent(o: Parameters<typeof mockBoard>[0]) {
      const api = await openWith([mine], o);
      fireEvent.keyDown(window, { key: "2" });
      fireEvent.click(
        within(sidePane())
          .getAllByRole("button", { name: /Edit/ })
          .find((b) => !b.hasAttribute("disabled"))!,
      );
      await waitFor(() => expect(dialogTitle()).toBe("Edit event"));
      return api;
    }

    it("asks the coach for a management text, and closes", async () => {
      const api = await editFirstEvent({ board: coachOn, extra: { "POST /investigations/:id/coach/rewrite": {} } });

      fireEvent.click(screen.getByText("Draft it with the coach"));

      expect(await screen.findByText("The coach is drafting it; the draft appears as a card")).toBeInTheDocument();
      const body = api.called(`POST /investigations/${inv.id}/coach/rewrite`)[0]!.body as {
        target: string;
        event_id: string;
      };
      expect(body.target).toBe("event");
      expect(events.map((e) => e.id)).toContain(body.event_id);
      expect(dialogTitle()).toBeNull();
    });

    it("says why the coach could not draft it", async () => {
      await editFirstEvent({
        board: coachOn,
        extra: { "POST /investigations/:id/coach/rewrite": reply(409, { detail: "The coach is paused" }) },
      });

      fireEvent.click(screen.getByText("Draft it with the coach"));

      expect(await screen.findByText("The coach is paused")).toBeInTheDocument();
    });

    it("keeps the form open when the coach could not draft it (regression: it closed and dropped the edits)", async () => {
      await editFirstEvent({
        board: coachOn,
        extra: { "POST /investigations/:id/coach/rewrite": reply(429, { detail: "The coach is busy; try again" }) },
      });

      fireEvent.click(screen.getByText("Draft it with the coach"));

      expect(await screen.findByText("The coach is busy; try again")).toBeInTheDocument();
      expect(dialogTitle()).toBe("Edit event");
    });

    it("asks the coach once when its button is clicked again while the form waits for the answer", async () => {
      const api = await editFirstEvent({
        board: coachOn,
        extra: { "POST /investigations/:id/coach/rewrite": () => new Promise(() => undefined) },
      });

      fireEvent.click(screen.getByText("Draft it with the coach"));
      fireEvent.click(screen.getByText("Draft it with the coach"));

      expect(api.called(`POST /investigations/${inv.id}/coach/rewrite`)).toHaveLength(1);
    });

    it("isn't offered with the coach off", async () => {
      await editFirstEvent({});

      expect(screen.queryByText("Draft it with the coach")).not.toBeInTheDocument();
    });
  });

  describe("Suggest events", () => {
    function suggestFromPane(): void {
      fireEvent.keyDown(window, { key: "2" });
      fireEvent.click(within(sidePane()).getByRole("button", { name: "Suggest events" }));
    }

    it("asks which card, listing the cards with timestamps, newest first", async () => {
      const api = await openWith([mine, ...excerpts.slice(0, 2), eventCard]);

      suggestFromPane();

      expect(dialogTitle()).toBe("Suggest events from which card?");
      const options = within(document.querySelector<HTMLElement>(".modal")!).getAllByRole("button", {
        name: /excerpt ·/,
      });
      expect(options.map((o) => o.textContent)).toEqual(
        [excerpts[1]!, excerpts[0]!].map((c) => `${c.body.split("\n")[0]!.slice(0, 120)}excerpt · ${c.author_name}`),
      );
      fireEvent.click(options[0]!);
      await waitFor(() => expect(dialogTitle()).toBe("Make events from this card"));
      expect(api.called(`POST /investigations/${inv.id}/events/suggest`).map((c) => c.body)).toEqual([
        { card_id: excerpts[1]!.id },
      ]);
    });

    it("names a card without text by its file", async () => {
      const log = card({
        id: "crd_log",
        kind: "file",
        body: "",
        evidence: { ...excerpt.evidence!, id: "evd_log", kind: "file", filename: "proxy.log", has_text: true },
      });
      await openWith([log]);

      suggestFromPane();

      expect(
        within(document.querySelector<HTMLElement>(".modal")!).getByRole("button", { name: /^proxy\.log/ }),
      ).toBeInTheDocument();
    });

    it("says when no card has timestamps", async () => {
      await openWith([mine]);

      suggestFromPane();

      expect(
        screen.getByText("No card has timestamps yet. Paste log lines into the composer first."),
      ).toBeInTheDocument();
    });

    it("uses the card under the cursor when it has timestamps", async () => {
      const api = await openWith([mine, excerpt]);
      fireEvent.click(cardEl(excerpt.id));

      suggestFromPane();

      await waitFor(() => expect(dialogTitle()).toBe("Make events from this card"));
      expect(api.called(`POST /investigations/${inv.id}/events/suggest`).map((c) => c.body)).toEqual([
        { card_id: excerpt.id },
      ]);
    });

    it("'Edit first' opens a suggestion in the event form", async () => {
      const suggestion = {
        occurred_at: "2026-09-21T14:31:07Z",
        precision: "second",
        kind: "network",
        source: { type: "ip", value: "10.4.2.17" },
        target: { type: "ip", value: "203.0.113.44" },
        principal: null,
        description_analyst: "proxy GET /update/stage2.bin",
        observables: [],
        line_start: 0,
        already_added: false,
        card_id: excerpt.id,
      };
      await openWith([excerpt], { extra: { "POST /investigations/:id/events/suggest": [suggestion] } });
      fireEvent.click(cardEl(excerpt.id));
      fireEvent.keyDown(window, { key: "m" });

      fireEvent.click(await screen.findByRole("button", { name: "Edit first" }));

      await waitFor(() => expect(dialogTitle()).toBe("New event"));
      expect(screen.getByDisplayValue("proxy GET /update/stage2.bin")).toBeInTheDocument();
    });
  });

  it("resubmits a returned action request from the Summary tab", async () => {
    const returned = { ...actionRequests[0]!, status: "returned", intel_note: "Add the proxy evidence" };
    await openWith([mine], { extra: { "GET /investigations/:id/action-requests": [returned] } });

    fireEvent.click(await within(sidePane()).findByRole("button", { name: "Add evidence and resubmit" }));

    await waitFor(() => expect(dialogTitle()).toBe("Resubmit action request"));
  });

  it.each([
    ["Change", "Change the hypothesis"],
    ["Link", "Link another investigation"],
    ["Request action", "Request action"],
    ["Ask", "Ask Gold cell"],
  ])("the Summary tab's %s opens %s", async (button, title) => {
    await openWith([mine]);

    fireEvent.click(await within(sidePane()).findByRole("button", { name: button }));

    await waitFor(() => expect(dialogTitle()).toBe(title));
  });

  it("the Events tab's Event button opens a new event", async () => {
    await openWith([mine]);
    fireEvent.keyDown(window, { key: "2" });

    fireEvent.click(within(sidePane()).getByRole("button", { name: /^Event/ }));

    await waitFor(() => expect(dialogTitle()).toBe("New event"));
  });

  it("the Evidence tab's Upload opens the file picker", async () => {
    await openWith([mine]);
    fireEvent.keyDown(window, { key: "6" });

    fireEvent.click(within(sidePane()).getByRole("button", { name: /Upload/ }));

    expect(document.querySelector<HTMLInputElement>('input[type="file"]')!.accept).toBe(FILE_ACCEPT);
  });

  it("the Observables tab's Add asks for a value to tag", async () => {
    await openWith([mine]);
    fireEvent.keyDown(window, { key: "4" });

    fireEvent.click(within(sidePane()).getByRole("button", { name: /Add/ }));

    expect(await screen.findByRole("textbox", { name: "Value" })).toBeInTheDocument();
  });
});

describe("Deconfliction notices", () => {
  it("links the other board as related", async () => {
    const api = await openWith([notice], { extra: { "POST /investigations/:id/links": {} } });

    fireEvent.click(within(stream()).getByRole("button", { name: "Link" }));

    expect(await screen.findByText("Linked as related")).toBeInTheDocument();
    expect(api.called(`POST /investigations/${inv.id}/links`).map((c) => c.body)).toEqual([
      { to_id: other.id, relation: "related" },
    ]);
  });

  it("says why a link failed", async () => {
    await openWith([notice], {
      extra: { "POST /investigations/:id/links": reply(409, { detail: "Already linked" }) },
    });

    fireEvent.click(within(stream()).getByRole("button", { name: "Link" }));

    expect(await screen.findByText("Already linked")).toBeInTheDocument();
  });

  it("peeks at the other board, and Escape closes the peek first", async () => {
    await openWith([notice], { extra: { "GET /investigations/:id/adjacent/:other/peek": peek } });

    fireEvent.click(screen.getByRole("button", { name: "Peek" }));
    expect(await screen.findByRole("dialog", { name: "Peek at an adjacent board" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Peek at an adjacent board" })).not.toBeInTheDocument(),
    );
  });

  it("offers to consolidate the two boards", async () => {
    await openWith([notice]);

    fireEvent.click(screen.getByRole("button", { name: "Consolidate" }));

    await waitFor(() => expect(dialogTitle()).toBe("Consolidate two boards"));
  });
});

describe("The selection for a TTP report", () => {
  async function pickTwo(o: Parameters<typeof mockBoard>[0] = {}, url = BOARD_URL) {
    const api = await openWith([eventCard, excerpt], o, url);
    fireEvent.click(cardEl(eventCard.id), { ctrlKey: true });
    fireEvent.click(cardEl(excerpt.id), { ctrlKey: true });
    expect(await screen.findByText("2 cards")).toBeInTheDocument();
    return api;
  }

  it("reports the picked cards as a TTP: an event card stands for its event", async () => {
    await pickTwo();

    fireEvent.click(within(selectBar()).getByRole("button", { name: /Report as TTP/ }));

    expect(await screen.findByText(/^From 1 event and 1 card\./)).toBeInTheDocument();
  });

  it("counts picked events and cards apart", async () => {
    await pickTwo();
    fireEvent.keyDown(window, { key: "2" });

    fireEvent.click(within(sidePane()).getAllByRole("checkbox", { name: "Select for a TTP report" })[0]!);

    expect(await screen.findByText("1 event, 2 cards")).toBeInTheDocument();
  });

  it("X on a picked card puts it back", async () => {
    await pickTwo();
    fireEvent.click(cardEl(excerpt.id));

    fireEvent.keyDown(window, { key: "x" });

    expect(await screen.findByText("1 card")).toBeInTheDocument();
  });

  it("clears the picked cards", async () => {
    await pickTwo();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(screen.queryByText("2 cards")).not.toBeInTheDocument();
    expect(cardEl(excerpt.id).closest(".stream-item")).not.toHaveClass("picked");
  });

  it("adds the picked cards to the open draft: the event, and the excerpt's evidence", async () => {
    const api = await pickTwo(
      {
        extra: {
          "GET /ttp-reports/:id": draft,
          "POST /ttp-reports/:id/events": {},
          "POST /ttp-reports/:id/evidence": {},
        },
      },
      `${BOARD_URL}?ttp=${draft.id}`,
    );

    fireEvent.click(await screen.findByRole("button", { name: `Add to ${draft.key}` }));

    expect(await screen.findByText(`Added to ${draft.key}`)).toBeInTheDocument();
    expect(
      api.calls.filter((c) => c.method === "POST" && c.path.startsWith("/ttp-reports/")).map((c) => [c.path, c.body]),
    ).toEqual([
      [`/ttp-reports/${draft.id}/events`, { id: eventCard.event_id }],
      [`/ttp-reports/${draft.id}/evidence`, { id: excerpt.evidence!.id }],
    ]);
    await waitFor(() => expect(screen.queryByText("2 cards")).not.toBeInTheDocument());
  });

  it("adds the selection once when Add is clicked twice (regression: each click cited it all again)", async () => {
    const api = await pickTwo(
      {
        extra: {
          "GET /ttp-reports/:id": draft,
          "POST /ttp-reports/:id/events": () => new Promise(() => undefined),
          "POST /ttp-reports/:id/evidence": {},
        },
      },
      `${BOARD_URL}?ttp=${draft.id}`,
    );
    const add = await screen.findByRole("button", { name: `Add to ${draft.key}` });

    fireEvent.click(add);
    fireEvent.click(add);

    expect(api.called(`POST /ttp-reports/${draft.id}/events`)).toHaveLength(1);
    expect(add).toBeDisabled();
  });

  it("cites nothing for a picked note: it has no event or evidence", async () => {
    const api = await openWith([mine], { extra: { "GET /ttp-reports/:id": draft } }, `${BOARD_URL}?ttp=${draft.id}`);
    fireEvent.click(cardEl(mine.id), { ctrlKey: true });

    fireEvent.click(await screen.findByRole("button", { name: `Add to ${draft.key}` }));

    await waitFor(() => expect(screen.queryByText("1 card")).not.toBeInTheDocument()); // done: the selection clears
    expect(api.calls.filter((c) => c.method === "POST" && c.path.startsWith("/ttp-reports/"))).toEqual([]);
  });

  it("shows a discussion card on the board when it is clicked in the drawer", async () => {
    const comment = card({ id: "crd_comment", body: "Is FS-01 the only target?", ttp_report_id: draft.id });
    await openWith([mine, comment], { extra: { "GET /ttp-reports/:id": draft } }, `${BOARD_URL}?ttp=${draft.id}`);
    const drawer = await screen.findByRole("dialog", { name: `TTP report ${draft.key}` });

    fireEvent.click(within(drawer).getByTitle("Show on the board"));

    await waitFor(() => expect(cardEl(comment.id)).toHaveClass("selected"));
  });

  it("keeps the selection and says why when adding to the draft fails", async () => {
    await pickTwo(
      {
        extra: {
          "GET /ttp-reports/:id": draft,
          "POST /ttp-reports/:id/events": reply(409, { detail: "The report is under review" }),
        },
      },
      `${BOARD_URL}?ttp=${draft.id}`,
    );

    fireEvent.click(await screen.findByRole("button", { name: `Add to ${draft.key}` }));

    expect(await screen.findByText("The report is under review")).toBeInTheDocument();
    expect(screen.getByText("2 cards")).toBeInTheDocument();
  });

  it("offers no 'Add to' for a report that isn't an editable draft", async () => {
    await pickTwo({ extra: { "GET /ttp-reports/:id": recordedTtp } }, `${BOARD_URL}?ttp=${recordedTtp.id}`);

    await screen.findByRole("dialog", { name: `TTP report ${recordedTtp.key}` });
    expect(screen.queryByRole("button", { name: /^Add to/ })).not.toBeInTheDocument();
  });

  it("opens a new report and clears the selection once it is created", async () => {
    const created = { ...draft, id: "ttp_new", key: "BLUE1-T7" };
    const api = await pickTwo({
      extra: { "POST /investigations/:id/ttp-reports": created, "GET /ttp-reports/:id": created },
    });
    fireEvent.keyDown(window, { key: "T", shiftKey: true });

    fireEvent.click(await screen.findByRole("button", { name: "Without a technique" }));

    expect(
      await screen.findByRole("dialog", { name: "TTP report BLUE1-T7" }, { timeout: NEW_REPORT_OPENS_MS }),
    ).toBeInTheDocument();
    expect(screen.queryByText("2 cards")).not.toBeInTheDocument();
    expect(api.called(`POST /investigations/${inv.id}/ttp-reports`)[0]!.body).toMatchObject({
      event_ids: [eventCard.event_id],
      card_ids: [excerpt.id],
    });
  });
});
