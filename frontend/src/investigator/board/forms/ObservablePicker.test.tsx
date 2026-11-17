import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, nth, reply } from "../../../test/render";
import { ObservablePicker } from "./ObservablePicker";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import observables from "../../../test/fixtures/api/investigation-observables.json";

const inv = recordedBoard.investigation;
const first = nth(observables, 0);

function renderPicker(route: unknown) {
  const api = mockApi({ "GET /investigations/:id/observables": route });
  const onPick = vi.fn();
  renderInBoard(<ObservablePicker invId={inv.id} onPick={onPick} />);
  return { api, onPick, box: screen.getByRole("combobox") };
}

describe("Observable picker", () => {
  it("offers the board's observables", async () => {
    const { box, onPick } = renderPicker(observables);

    await userEvent.type(box, first.value);
    await userEvent.click(nth(await screen.findAllByRole("option", { name: new RegExp(first.value) }), 0));

    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ observable_id: first.id, value: first.value }));
  });

  it("says why the board's observables failed to load, and still takes a typed value", async () => {
    const { box, onPick } = renderPicker(reply(500, { detail: "Database unavailable" }));

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the board's observables");
    expect(error).toHaveTextContent("Database unavailable");
    await userEvent.type(box, "evil.example");
    await userEvent.click(nth(await screen.findAllByRole("option", { name: /^Add evil\.example/ }), 0));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ value: "evil.example" }));
  });

  it("loads the board's observables again on Try again", async () => {
    const { api, box } = renderPicker(failOnce(observables));
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByTestId("load-error")).not.toBeInTheDocument());

    await userEvent.type(box, first.value);
    expect(nth(await screen.findAllByRole("option", { name: new RegExp(first.value) }), 0)).toBeInTheDocument();
    expect(api.called(`GET /investigations/${inv.id}/observables`)).toHaveLength(2);
  });
});
