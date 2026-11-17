import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Field } from "@shared/ui/Field";
import { latestToast, renderPage } from "../../../test/render";
import { AutoText } from "./AutoText";
import board from "../../../test/fixtures/api/investigation.json";

const summary = board.investigation.summary;
/** The pause after the last keystroke before the field saves itself. */
const AUTOSAVE_DELAY_MS = 700;

/** An AutoText whose value can also change from elsewhere (another user's edit arriving). */
function Harness({ onSave, single }: { onSave: (v: string) => Promise<unknown>; single?: boolean }) {
  const [value, setValue] = useState(summary);
  return (
    <>
      <button onClick={() => setValue("Changed by a teammate")}>outside edit</button>
      <AutoText value={value} onSave={onSave} ariaLabel="summary" single={single} />
    </>
  );
}

function renderField(onSave = vi.fn(() => Promise.resolve()), single?: boolean) {
  const out = renderPage(<Harness onSave={onSave} single={single} />);
  return { ...out, onSave, box: screen.getByRole("textbox", { name: "summary" }) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("AutoText: saving by itself", () => {
  it("saves after a pause in typing, not before", async () => {
    vi.useFakeTimers();
    const { onSave, box } = renderField();
    fireEvent.focus(box);

    fireEvent.change(box, { target: { value: "Draft one" } });
    act(() => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    });
    expect(onSave).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));

    expect(onSave).toHaveBeenCalledWith("Draft one");
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("saves once, with the last text, after several quick changes", async () => {
    vi.useFakeTimers();
    const { onSave, box } = renderField();
    fireEvent.focus(box);

    fireEvent.change(box, { target: { value: "D" } });
    fireEvent.change(box, { target: { value: "Dr" } });
    fireEvent.change(box, { target: { value: "Draft" } });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS));

    expect(onSave.mock.calls).toEqual([["Draft"]]);
  });

  it("shows Saving… while the save is under way", async () => {
    let finish = (): void => undefined;
    const onSave = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { box } = renderField(onSave);

    await userEvent.type(box, "!");
    await userEvent.tab();

    expect(screen.getByText("Saving…")).toBeInTheDocument();
    finish();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("saves at once when the field loses focus", async () => {
    const { onSave, box } = renderField();

    await userEvent.type(box, "!");
    await userEvent.tab();

    expect(onSave).toHaveBeenCalledWith(`${summary}!`);
  });

  it("saves nothing when the text did not change", async () => {
    const { onSave, box } = renderField();

    await userEvent.type(box, "!{Backspace}");
    await userEvent.tab();

    expect(onSave).not.toHaveBeenCalled();
  });

  it("toasts a failed save and does not claim it saved", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("Network down"));
    const { box } = renderField(onSave);

    await userEvent.type(box, "!");
    await userEvent.tab();

    await waitFor(() => expect(latestToast()).toHaveTextContent("Network down"));
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(screen.queryByText("Saving…")).not.toBeInTheDocument();
  });

  it("keeps the typed text after a failed save, and says it is not saved (regression KD-28)", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("The server did not answer"));
    const { box } = renderField(onSave);

    await userEvent.type(box, " Unsaved.");
    await userEvent.tab();
    await waitFor(() => expect(latestToast()).toHaveTextContent("The server did not answer"));

    expect(box).toHaveValue(`${summary} Unsaved.`);
    expect(screen.getByText("Not saved")).toBeInTheDocument();
  });

  it("keeps unsaved text when an outside change arrives after a failed save (regression KD-28)", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("The server did not answer"));
    const { box } = renderField(onSave);
    await userEvent.type(box, " Unsaved.");
    await userEvent.tab();
    await waitFor(() => expect(latestToast()).toHaveTextContent("The server did not answer"));

    await userEvent.click(screen.getByRole("button", { name: "outside edit" }));

    expect(box).toHaveValue(`${summary} Unsaved.`);
  });

  it("tries a failed save again when the field loses focus again", async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new Error("The server did not answer")).mockResolvedValue(undefined);
    const { box } = renderField(onSave);
    await userEvent.type(box, " Unsaved.");
    await userEvent.tab();
    await screen.findByText("Not saved");

    await userEvent.click(box);
    await userEvent.tab();

    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(onSave.mock.calls).toEqual([[`${summary} Unsaved.`], [`${summary} Unsaved.`]]);
  });

  it("keeps the typed text while the save on blur is in flight", async () => {
    let finish = (): void => undefined;
    const onSave = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { box } = renderField(onSave);
    await userEvent.type(box, "!");

    await userEvent.tab();

    expect(box).toHaveValue(`${summary}!`);
    finish();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(box).toHaveValue(`${summary}!`);
  });

  it("shows an outside change once the field's own save is done", async () => {
    const { box } = renderField();
    await userEvent.type(box, "!");
    await userEvent.tab();
    await screen.findByText("Saved");

    await userEvent.click(screen.getByRole("button", { name: "outside edit" }));

    expect(box).toHaveValue("Changed by a teammate");
  });

  it("saves a pending change when it goes away", () => {
    vi.useFakeTimers();
    const { onSave, box, unmount } = renderField();
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "Unsaved draft" } });

    unmount();

    expect(onSave).toHaveBeenCalledWith("Unsaved draft");
  });
});

describe("AutoText: saves in flight", () => {
  /** An onSave whose saves wait until the test finishes them, in any order. */
  function heldSaves() {
    const finishers: (() => void)[] = [];
    const onSave = vi.fn(() => new Promise<void>((resolve) => finishers.push(resolve)));
    return { onSave, finish: (i: number) => finishers[i]?.() };
  }

  it("waits for the save in flight, then saves only the latest text (regression: an older save could land last)", async () => {
    vi.useFakeTimers();
    const { onSave, finish } = heldSaves();
    const { box } = renderField(onSave);
    fireEvent.focus(box);

    fireEvent.change(box, { target: { value: "One" } });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS));
    fireEvent.change(box, { target: { value: "One two" } });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS));
    fireEvent.change(box, { target: { value: "One two three" } });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS));

    expect(onSave.mock.calls).toEqual([["One"]]);
    finish(0);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(onSave.mock.calls).toEqual([["One"], ["One two three"]]);
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    finish(1);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("saves the latest text after a save in flight fails (regression: an older save could land last)", async () => {
    vi.useFakeTimers();
    const finishers: ((ok: boolean) => void)[] = [];
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => finishers.push((ok) => (ok ? resolve() : reject(new Error("Busy"))))),
    );
    const { box } = renderField(onSave);
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "One" } });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS));
    fireEvent.change(box, { target: { value: "One two" } });
    fireEvent.blur(box);
    expect(onSave.mock.calls).toEqual([["One"]]);

    finishers[0]?.(false);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(onSave.mock.calls).toEqual([["One"], ["One two"]]);
    finishers[1]?.(true);
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(box).toHaveValue("One two");
  });
});

describe("AutoText: edits from elsewhere", () => {
  it("shows an outside change while the field is not being edited", async () => {
    const { box } = renderField();

    await userEvent.click(screen.getByRole("button", { name: "outside edit" }));

    expect(box).toHaveValue("Changed by a teammate");
  });

  it("keeps the text being typed when an outside change arrives", async () => {
    const { box } = renderField();
    await userEvent.type(box, " (mine)");

    fireEvent.click(screen.getByRole("button", { name: "outside edit" }));

    expect(box).toHaveValue(`${summary} (mine)`);
  });
});

describe("AutoText: one line", () => {
  it("saves on Enter", async () => {
    const { onSave } = renderField(undefined, true);
    const box = screen.getByRole("textbox", { name: "summary" });

    await userEvent.type(box, "!{Enter}");

    expect(onSave).toHaveBeenCalledWith(`${summary}!`);
    expect(box).not.toHaveFocus();
  });
});

describe("AutoText: its name", () => {
  it.each([
    ["a growing text area", false],
    ["one line", true],
  ])("takes its name from the field around it, as %s (regression: the label named nothing)", (_what, single) => {
    renderPage(
      <Field label="Draft for Management">
        <AutoText value={summary} onSave={vi.fn(() => Promise.resolve())} ariaLabel="draft" single={single} />
      </Field>,
    );

    expect(screen.getByLabelText("Draft for Management")).toBe(
      screen.getByRole("textbox", { name: "Draft for Management" }),
    );
  });

  it("keeps its own name outside a field", () => {
    renderField();

    expect(screen.getByRole("textbox", { name: "summary" })).toBeInTheDocument();
  });
});
