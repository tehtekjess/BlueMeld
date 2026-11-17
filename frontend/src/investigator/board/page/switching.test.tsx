// Moving between boards, and between TTP reports in the drawer, without leaving the page: nothing
// typed or opened on one carries over to the next.
import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Card } from "@shared/types";
import actors from "../../../test/fixtures/api/threat-actors.json";
import { me } from "../boardTestKit";
import { draft, drawerOf } from "../ttp/ttpTestKit";
import {
  BOARD_URL,
  boardLoaded,
  boardRoutes,
  boardWith,
  card,
  cardEl,
  giveLayout,
  inv,
  moveTo,
  openBoardToMove,
  recordedCards,
} from "./pageTestKit";
import { mockApi } from "../../../test/render";

const note = recordedCards.find((c) => c.kind === "note")!;
const OTHER = "inv_other_board";
const OTHER_TITLE = "Beaconing from the finance VLAN";
const otherUrl = `/w/${inv.workspace_id}/i/${OTHER}`;

/** Two boards, the recorded one and OTHER, each with its own cards; cards the page posts are kept. */
function mockTwoBoards(extra: Record<string, unknown> = {}) {
  const posted: Card[] = [];
  const api = mockApi(
    boardRoutes({
      extra: {
        "GET /investigations/:id": (_c: unknown, p: Record<string, string>) =>
          boardWith({ investigation: p.id === inv.id ? {} : { id: p.id, number: 99, title: OTHER_TITLE } }),
        "GET /investigations/:id/cards": (_c: unknown, p: Record<string, string>) => [
          ...(p.id === inv.id ? [note] : []),
          ...posted.filter((c) => c.investigation_id === p.id),
        ],
        "POST /investigations/:id/cards": (c: { body: unknown }, p: Record<string, string>) => {
          const made = card({
            id: `crd_posted_${posted.length + 1}`,
            investigation_id: p.id,
            body: (c.body as { body: string }).body,
            author_id: me.user.id,
          });
          posted.push(made);
          return made;
        },
        "PATCH /cards/:id": {},
        "DELETE /cards/:id/lock": {},
        ...extra,
      },
    }),
  );
  return { api, posted };
}

function composer(): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "New card" });
}

/** Type in the composer and wait for the card it creates on `invId`. */
async function typeACard(api: ReturnType<typeof mockApi>, invId: string, text: string): Promise<void> {
  fireEvent.change(composer(), { target: { value: text } });
  await waitFor(() => expect(api.called(`POST /investigations/${invId}/cards`)).toHaveLength(1), { timeout: 2000 });
}

beforeEach(() => giveLayout());

describe("moving to another board", () => {
  it("drops the reply target of the board it left (regression W2-FA-2: the reply carried over and B refused the card)", async () => {
    const { api } = mockTwoBoards();
    openBoardToMove();
    await boardLoaded();
    fireEvent.click(within(cardEl(note.id)).getByRole("button", { name: "Reply" }));
    expect(await screen.findByText(/Replying to/)).toBeInTheDocument();

    moveTo(otherUrl);
    await boardLoaded(OTHER_TITLE);
    await typeACard(api, OTHER, "seen here too");

    expect(screen.queryByText(/Replying to/)).not.toBeInTheDocument();
    expect(api.called(`POST /investigations/${OTHER}/cards`)[0]?.body).not.toHaveProperty("reply_to_id");
  });

  it("posts a card typed on the board it came back to, to that board (regression W2-FA-2: it finished the other board's card)", async () => {
    const { api } = mockTwoBoards();
    openBoardToMove();
    await boardLoaded();
    moveTo(otherUrl);
    await boardLoaded(OTHER_TITLE);
    await typeACard(api, OTHER, "half a note for the other board");

    moveTo(BOARD_URL); // the first board is in the cache: Back shows it at once
    await boardLoaded();
    expect(composer()).toHaveValue("");
    await typeACard(api, inv.id, "a note for this board");
    fireEvent.keyDown(composer(), { key: "Enter" });

    await waitFor(() => expect(composer()).toHaveValue(""));
    // the other board's card keeps its own text (leaving that board saved it once more)
    expect(api.called("PATCH /cards/crd_posted_1").map((c) => c.body)).not.toContainEqual({
      body: "a note for this board",
    });
  });

  it("shows the user's own unfinished card again on the board they come back to (regression W2-FA-2: it stayed hidden)", async () => {
    const { api } = mockTwoBoards();
    const { client } = openBoardToMove();
    await boardLoaded();
    await typeACard(api, inv.id, "half a note left here");
    moveTo(otherUrl);
    await boardLoaded(OTHER_TITLE);

    moveTo(BOARD_URL);
    await boardLoaded();
    await act(() => client.invalidateQueries({ queryKey: ["cards", inv.id] }));

    await waitFor(() => expect(cardEl("crd_posted_1")).toHaveTextContent("half a note left here"));
  });
});

describe("moving the TTP drawer to another report", () => {
  const reportA = draft({ id: "ttp_report_a", key: "BLUE1-T101", behavior: "A's saved behavior" });
  const reportB = draft({ id: "ttp_report_b", key: "BLUE1-T102", behavior: "B's saved behavior" });
  const reports = {
    "GET /ttp-reports/:id": (_c: unknown, p: Record<string, string>) => (p.id === reportA.id ? reportA : reportB),
    "GET /threat-actors": actors,
    "GET /ttp-reports/:id/versions": [],
  };
  const patches = (api: ReturnType<typeof mockApi>) =>
    api.calls.filter((c) => c.method === "PATCH").map((c) => [c.path, c.body]);

  async function typeInAWithBCached(text: string): Promise<HTMLElement> {
    openBoardToMove(`${BOARD_URL}?ttp=${reportB.id}`);
    await drawerOf(reportB);
    moveTo(`${BOARD_URL}?ttp=${reportA.id}`);
    await drawerOf(reportA);
    const behavior = screen.getByDisplayValue("A's saved behavior");
    act(() => behavior.focus());
    fireEvent.change(behavior, { target: { value: text } });
    return behavior;
  }

  it("saves what was typed in one report to that report, not to the one shown next (regression W2-FA-1)", async () => {
    const { api } = mockTwoBoards({ ...reports, "PATCH /ttp-reports/:id": {} });
    await typeInAWithBCached("A's behavior, typed just now");

    moveTo(`${BOARD_URL}?ttp=${reportB.id}`); // Back: no blur, B comes from the cache
    await drawerOf(reportB);

    await waitFor(() => expect(patches(api)).toHaveLength(1), { timeout: 2000 });
    expect(patches(api)).toEqual([[`/ttp-reports/${reportA.id}`, { behavior: "A's behavior, typed just now" }]]);
  });

  it("sends a save queued behind a slow one to the report it was typed in (regression W2-FA-1)", async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => (release = r));
    let saves = 0;
    const { api } = mockTwoBoards({
      ...reports,
      "PATCH /ttp-reports/:id": async () => {
        saves += 1;
        if (saves === 1) await slow;
        return {};
      },
    });
    const behavior = await typeInAWithBCached("first words");
    await waitFor(() => expect(saves).toBe(1), { timeout: 2000 });
    fireEvent.change(behavior, { target: { value: "first words, and the rest" } });

    act(() => behavior.blur()); // a click on B's row in the TTP reports tab
    moveTo(`${BOARD_URL}?ttp=${reportB.id}`);
    await drawerOf(reportB);
    await act(async () => {
      release();
      await slow;
    });

    await waitFor(() => expect(saves).toBe(2), { timeout: 2000 });
    expect(patches(api)).toEqual([
      [`/ttp-reports/${reportA.id}`, { behavior: "first words" }],
      [`/ttp-reports/${reportA.id}`, { behavior: "first words, and the rest" }],
    ]);
  });
});
