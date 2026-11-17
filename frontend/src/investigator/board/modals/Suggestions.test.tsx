import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, reply } from "../../../test/render";
import { Suggestions } from "./Suggestions";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import cards from "../../../test/fixtures/api/investigation-cards.json";
import recordedEvents from "../../../test/fixtures/api/investigation-events.json";
import type { TimelineEvent } from "@shared/types";

const inv = recordedBoard.investigation;
const card = cards.find((c) => c.kind === "excerpt")!;
const events = recordedEvents as unknown as TimelineEvent[];
const delivery = events.find((e) => e.source && e.target)!;
const execution = events.find((e) => e.principal && !e.source)!;

// what POST /events/suggest reads from two log lines like the recorded events'
const routedLine = {
  occurred_at: delivery.occurred_at,
  precision: delivery.precision,
  kind: delivery.kind,
  source: { type: "ip", value: delivery.source!.label },
  target: { type: "host", value: delivery.target!.label },
  principal: null,
  description_analyst: delivery.description_analyst,
  observables: [],
  line_start: 0,
  already_added: false,
  card_id: card.id,
};
const localLine = {
  ...routedLine,
  occurred_at: execution.occurred_at,
  kind: execution.kind,
  source: null,
  target: { type: "host", value: execution.target!.label },
  principal: { type: "user", subtype: "domain_account", value: execution.principal!.value },
  description_analyst: execution.description_analyst,
  observables: [{ type: "process", subtype: "image", value: "powershell.exe" }],
  line_start: 1,
};
const addedLine = { ...routedLine, already_added: true, description_analyst: "an event already on the board" };

function renderSuggestions() {
  const props = { onClose: vi.fn(), onSaved: vi.fn(), onEdit: vi.fn() };
  renderInBoard(<Suggestions invId={inv.id} cardId={card.id} {...props} />);
  return props;
}

/** The dialog, closed and opened again on the same card (as M does) within one page. */
function OpenAgain() {
  const [open, setOpen] = useState(true);
  if (!open) return <button onClick={() => setOpen(true)}>Make events again</button>;
  return (
    <Suggestions invId={inv.id} cardId={card.id} onClose={() => setOpen(false)} onSaved={vi.fn()} onEdit={vi.fn()} />
  );
}

async function findRow(text: string): Promise<HTMLElement> {
  return (await screen.findByText(text)).closest("li") as HTMLElement;
}

describe("Make events from a card", () => {
  it("asks the server to read the card's timestamped lines, and shows a spinner meanwhile", () => {
    const api = mockApi({ "POST /investigations/:id/events/suggest": [routedLine] });
    renderSuggestions();

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(api.called(`POST /investigations/${inv.id}/events/suggest`).map((c) => c.body)).toEqual([
      { card_id: card.id },
    ]);
  });

  it("shows a load error, and Try again reads the card again", async () => {
    mockApi({ "POST /investigations/:id/events/suggest": reply(500, { detail: "Parser crashed" }) });
    renderSuggestions();
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not read this card's timestamps");
    mockApi({ "POST /investigations/:id/events/suggest": [routedLine] });

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await findRow(routedLine.description_analyst)).toBeInTheDocument();
  });

  it("says when the card has no timestamps", async () => {
    mockApi({ "POST /investigations/:id/events/suggest": [] });
    renderSuggestions();

    expect(await screen.findByText("No timestamps found in this card")).toBeInTheDocument();
  });

  it("shows each line as an event: from where to where, and who acted", async () => {
    mockApi({ "POST /investigations/:id/events/suggest": [routedLine, localLine] });
    renderSuggestions();

    const routed = await findRow(routedLine.description_analyst);
    const local = await findRow(localLine.description_analyst);

    expect(within(routed).getByText(routedLine.source.value)).toBeInTheDocument();
    expect(within(routed).getByText(routedLine.target.value)).toBeInTheDocument();
    expect(within(local).getByText(`as ${localLine.principal.value}`)).toBeInTheDocument();
  });

  it("adds a line as an event from the card, and marks it added", async () => {
    const api = mockApi({
      "POST /investigations/:id/events/suggest": [routedLine, localLine],
      "POST /investigations/:id/events": {},
    });
    const { onSaved } = renderSuggestions();
    const row = await findRow(localLine.description_analyst);

    await userEvent.click(within(row).getByRole("button", { name: "Add event" }));

    expect(await within(row).findByText("added")).toBeInTheDocument();
    expect(api.called(`POST /investigations/${inv.id}/events`).map((c) => c.body)).toEqual([
      {
        occurred_at: localLine.occurred_at,
        precision: localLine.precision,
        kind: localLine.kind,
        source: null,
        target: localLine.target,
        principal: localLine.principal,
        observables: localLine.observables,
        description_analyst: localLine.description_analyst,
        card_id: card.id,
      },
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(
      within(await findRow(routedLine.description_analyst)).getByRole("button", { name: "Add event" }),
    ).toBeEnabled();
  });

  it("adds a line once on a double click (regression: a double click made two events)", async () => {
    const api = mockApi({
      "POST /investigations/:id/events/suggest": [routedLine, localLine],
      "POST /investigations/:id/events": () => new Promise(() => undefined),
    });
    renderSuggestions();
    const add = within(await findRow(localLine.description_analyst)).getByRole("button", { name: "Add event" });

    await userEvent.dblClick(add);

    expect(api.called(`POST /investigations/${inv.id}/events`)).toHaveLength(1);
    expect(add).toBeDisabled();
    expect(
      within(await findRow(routedLine.description_analyst)).getByRole("button", { name: "Add event" }),
    ).toBeEnabled();
  });

  it("marks a line already on the board as added, with nothing to do", async () => {
    mockApi({ "POST /investigations/:id/events/suggest": [addedLine] });
    renderSuggestions();

    const row = await findRow(addedLine.description_analyst);

    expect(within(row).getByText("added")).toBeInTheDocument();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  });

  it("opens the event form on a line to edit it first", async () => {
    mockApi({ "POST /investigations/:id/events/suggest": [localLine] });
    const { onEdit } = renderSuggestions();

    await userEvent.click(
      within(await findRow(localLine.description_analyst)).getByRole("button", { name: "Edit first" }),
    );

    expect(onEdit).toHaveBeenCalledWith({
      occurred_at: localLine.occurred_at,
      precision: localLine.precision,
      kind: localLine.kind,
      source: null,
      target: localLine.target,
      principal: localLine.principal,
      observables: localLine.observables,
      description_analyst: localLine.description_analyst,
      card_id: card.id,
    });
  });

  it("reads the card again when opened again, so a line added a moment ago shows as added (regression W2-FA-6: it offered Add event again)", async () => {
    let added = false;
    const api = mockApi({
      // the server marks a line added once the card has an event with its text
      "POST /investigations/:id/events/suggest": () => [{ ...routedLine, already_added: added }],
      "POST /investigations/:id/events": () => {
        added = true;
        return {};
      },
    });
    renderInBoard(<OpenAgain />); // one page: the second dialog shares the first one's data cache
    await userEvent.click(
      within(await findRow(routedLine.description_analyst)).getByRole("button", { name: "Add event" }),
    );
    await within(await findRow(routedLine.description_analyst)).findByText("added");

    await userEvent.click(screen.getByRole("button", { name: "Close" })); // closed, then M on the same card
    await userEvent.click(screen.getByRole("button", { name: "Make events again" }));

    expect(await within(await findRow(routedLine.description_analyst)).findByText("added")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add event" })).not.toBeInTheDocument();
    expect(api.called(`POST /investigations/${inv.id}/events/suggest`)).toHaveLength(2);
  });

  it("toasts a refused add and leaves the line to add", async () => {
    mockApi({
      "POST /investigations/:id/events/suggest": [routedLine],
      "POST /investigations/:id/events": reply(409, { detail: "The board is closed" }),
    });
    const { onSaved } = renderSuggestions();
    const row = await findRow(routedLine.description_analyst);

    await userEvent.click(within(row).getByRole("button", { name: "Add event" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The board is closed"));
    expect(within(row).getByRole("button", { name: "Add event" })).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("closes", async () => {
    mockApi({ "POST /investigations/:id/events/suggest": [] });
    const { onClose } = renderSuggestions();

    await userEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
