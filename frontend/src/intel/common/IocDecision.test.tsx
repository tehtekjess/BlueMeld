import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockApi } from "../../test/render";
import { IocDecision } from "./IocDecision";
import observable from "../../test/fixtures/api/intel-observable.json";

describe("IOC decision", () => {
  const decide = () => mockApi({ "POST /observables/:id/ioc": observable });

  it("clears the note when the box is emptied, and keeps it when untouched (defect 33)", async () => {
    const api = decide();
    render(<IocDecision obsId={observable.id} state={"candidate"} note={observable.ioc_note} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    let dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("textbox")).toHaveValue(observable.ioc_note);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    await expect.poll(() => api.called(`POST /observables/${observable.id}/ioc`)).toHaveLength(1);
    expect(api.calls[0]?.body).toEqual({ action: "no", note: "" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: observable.ioc_note } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm IOC" }));
    await expect.poll(() => api.calls).toHaveLength(2);
    expect(api.calls[1]?.body).toEqual({ action: "yes" }); // unchanged note: not sent, so the server keeps it
  });

  it("Clear keeps the note", async () => {
    const api = decide();
    render(<IocDecision obsId={observable.id} state={"yes"} note={observable.ioc_note} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await expect.poll(() => api.calls).toHaveLength(1);
    expect(api.calls[0]?.body).toEqual({ action: "unassessed" });
  });
});
