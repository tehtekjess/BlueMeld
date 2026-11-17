import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, nth, reply } from "../../../test/render";
import { ConsolidateDialog } from "./ConsolidateDialog";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import adjacent from "../../../test/fixtures/api/investigation-adjacent.json";
import ttpRows from "../../../test/fixtures/api/investigation-ttp-reports.json";

const inv = recordedBoard.investigation;
const near = nth(adjacent, 0).investigation;
const other = { id: near.id, number: near.number, title: near.title };
const keptHere = { ok: true, into: inv.id, ttp_reports_moved: 0, likely_duplicate_ttps: [] };
const movedThere = {
  ok: true,
  into: other.id,
  ttp_reports_moved: 2,
  likely_duplicate_ttps: [nth(ttpRows, 0).key, nth(ttpRows, 1).key],
};

function renderDialog() {
  const onClose = vi.fn();
  return { ...renderInBoard(<ConsolidateDialog other={other} onClose={onClose} />), onClose };
}

describe("Consolidate two boards", () => {
  it("folds the other board into this one by default, and says what moves", () => {
    mockApi({});
    renderDialog();

    expect(screen.getByRole("tab", { name: `#${other.number} into this board` })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText(/closes as merged; its cards, evidence, events/)).toHaveTextContent(
      `#${other.number} ${other.title} closes as merged`,
    );
  });

  it("merges the other board into this one, with the note, and reports that nothing had to move", async () => {
    const api = mockApi({ "POST /investigations/:id/merge": keptHere });
    const { ctx, onClose } = renderDialog();
    await userEvent.type(screen.getByRole("textbox"), "Same phishing wave");

    await userEvent.click(screen.getByRole("button", { name: "Consolidate" }));

    expect(await screen.findByRole("heading", { name: "Consolidated" })).toBeInTheDocument();
    expect(screen.getByText(/No TTP reports had to move\./)).toBeInTheDocument();
    expect(api.called(`POST /investigations/${other.id}/merge`).map((c) => c.body)).toEqual([
      { into_id: inv.id, note: "Same phishing wave" },
    ]);
    expect(ctx.changed).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("merges this board into the other, lists likely duplicate drafts, and leads to the survivor", async () => {
    const api = mockApi({ "POST /investigations/:id/merge": movedThere });
    const { onClose } = renderDialog();
    await userEvent.click(screen.getByRole("tab", { name: `This board into #${other.number}` }));
    expect(screen.getByText(/everything on it, TTP reports included, moves to/)).toHaveTextContent(
      `moves to #${other.number} ${other.title}`,
    );

    await userEvent.click(screen.getByRole("button", { name: "Consolidate" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Consolidated; 2 TTP reports moved"));
    expect(screen.getByText(/2 TTP reports moved with them\./)).toBeInTheDocument();
    expect(screen.getByText(movedThere.likely_duplicate_ttps[0]!)).toBeInTheDocument();
    expect(screen.getByText(movedThere.likely_duplicate_ttps[1]!)).toBeInTheDocument();
    expect(api.called(`POST /investigations/${inv.id}/merge`).map((c) => c.body)).toEqual([
      { into_id: other.id, note: "" },
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Open the surviving board" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("navigated-away")).toBeInTheDocument();
  });

  it("stays open and toasts a refused merge", async () => {
    mockApi({ "POST /investigations/:id/merge": reply(409, { detail: "A board under legal hold cannot be merged" }) });
    const { ctx, onClose } = renderDialog();

    await userEvent.click(screen.getByRole("button", { name: "Consolidate" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("A board under legal hold cannot be merged"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Consolidate" })).toBeEnabled());
    expect(screen.queryByRole("heading", { name: "Consolidated" })).not.toBeInTheDocument();
    expect(ctx.changed).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("merges nothing on Cancel", async () => {
    const api = mockApi({ "POST /investigations/:id/merge": keptHere });
    const { onClose } = renderDialog();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.calls).toEqual([]);
  });
});
