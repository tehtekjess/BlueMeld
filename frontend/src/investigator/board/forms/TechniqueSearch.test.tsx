import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, nth, reply } from "../../../test/render";
import { TechniqueSearch, type TechniqueHint } from "./TechniqueSearch";
import { renderInBoard } from "../boardTestKit";
import techniques from "../../../test/fixtures/api/techniques.json";
import type { ApiCall } from "../../../test/render";

const phishing = techniques.filter((t) => t.name.toLowerCase().includes("phishing"));
const hints: TechniqueHint[] = phishing.slice(0, 2).map((t) => ({
  attack_id: t.attack_id,
  name: t.name,
  why: "A mail log with an attachment is selected",
  tactics: t.tactics,
  has_template: false,
}));
const PLACEHOLDER = "Search technique ID or name (T1059, phishing, scheduled task…)";

function renderSearch(o: { hints?: TechniqueHint[]; selected?: string } = {}) {
  const api = mockApi({
    "GET /techniques": (c: ApiCall) => (c.query.get("q") === "phishing" ? phishing : []),
  });
  const onPick = vi.fn();
  renderInBoard(<TechniqueSearch onPick={onPick} hints={o.hints} selected={o.selected} autoFocus />);
  return { api, onPick, box: screen.getByPlaceholderText(PLACEHOLDER) };
}

describe("Technique search", () => {
  it("suggests techniques from the selection, with why", () => {
    renderSearch({ hints });

    expect(screen.getByText("Suggested from the selection")).toBeInTheDocument();
    expect(screen.getByText(nth(hints, 0).name)).toBeInTheDocument();
    expect(screen.getAllByText(`· ${nth(hints, 0).why}`)).toHaveLength(hints.length);
  });

  it("says to type when there are no suggestions", () => {
    renderSearch();

    expect(screen.getByText("Type to search ATT&CK.")).toBeInTheDocument();
  });

  it("searches the catalog after a pause in typing", async () => {
    const { api, box } = renderSearch({ hints });

    await userEvent.type(box, "phishing");

    expect(await screen.findByText(nth(phishing, -1).name)).toBeInTheDocument();
    expect(screen.queryByText("Suggested from the selection")).not.toBeInTheDocument();
    expect(api.called("GET /techniques").map((c) => c.query.get("q"))).toEqual(["phishing"]);
  });

  it("says when nothing matches", async () => {
    const { box } = renderSearch();

    await userEvent.type(box, "zzz");

    expect(await screen.findByText("No technique matches “zzz”.")).toBeInTheDocument();
  });

  it("picks a technique by click", async () => {
    const { onPick } = renderSearch({ hints });

    await userEvent.click(screen.getByText(nth(hints, 1).name));

    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ attack_id: nth(hints, 1).attack_id }));
  });

  it("moves through the list with the arrows and picks with Enter", async () => {
    const { onPick, box } = renderSearch({ hints });

    await userEvent.type(box, "{ArrowDown}{ArrowDown}{ArrowUp}{ArrowDown}{Enter}");

    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ attack_id: nth(hints, 1).attack_id }));
  });

  it("picks nothing on an Enter typed before the search has answered (regression W2-FA-12: it picked a suggestion)", async () => {
    const { onPick, box } = renderSearch({ hints });

    fireEvent.change(box, { target: { value: "phishing" } });
    fireEvent.keyDown(box, { key: "Enter" }); // within the pause before the search runs

    expect(onPick).not.toHaveBeenCalled();
    expect(await screen.findByText(nth(phishing, -1).name)).toBeInTheDocument();
    fireEvent.keyDown(box, { key: "Enter" }); // the answer is shown: Enter picks from it
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ attack_id: nth(phishing, 0).attack_id }));
  });

  it("does nothing on Enter when the list is empty", async () => {
    const { onPick, box } = renderSearch();

    await userEvent.type(box, "{ArrowUp}{Enter}");

    expect(onPick).not.toHaveBeenCalled();
  });

  it("marks the technique already chosen", () => {
    renderSearch({ hints, selected: nth(hints, 0).attack_id });

    expect(screen.getByText(nth(hints, 0).name).closest("button")).toHaveClass("sel");
  });

  it("marks a sub-technique hint as one", async () => {
    const sub = { ...nth(hints, 0), attack_id: `${nth(hints, 0).attack_id}.001`, tactics: undefined };
    const { onPick } = renderSearch({ hints: [sub] });

    await userEvent.click(screen.getByText(sub.name));

    await waitFor(() =>
      expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ is_subtechnique: true, tactics: [] })),
    );
  });
});

describe("Technique search: a failed search", () => {
  const down = reply(500, { detail: "Database unavailable" });

  function renderFailing(route: unknown) {
    const api = mockApi({ "GET /techniques": route });
    renderInBoard(<TechniqueSearch onPick={vi.fn()} autoFocus />);
    return { api, box: screen.getByPlaceholderText(PLACEHOLDER) };
  }

  it("says why the search failed, not that nothing matches", async () => {
    const { box } = renderFailing(down);

    await userEvent.type(box, "phishing");

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not search the techniques");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByText(/No technique matches/)).not.toBeInTheDocument();
  });

  it("shows no earlier results under a search that failed", async () => {
    const { box } = renderFailing((c: ApiCall) => (c.query.get("q") === "phishing" ? phishing : down));
    await userEvent.type(box, "phishing");
    await screen.findByText(nth(phishing, -1).name);

    await userEvent.clear(box);
    await userEvent.type(box, "zzz");

    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not search the techniques");
    expect(screen.queryByText(nth(phishing, -1).name)).not.toBeInTheDocument();
  });

  it("searches again on Try again", async () => {
    const { api, box } = renderFailing(failOnce(phishing));
    await userEvent.type(box, "phishing");
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(nth(phishing, -1).name)).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(api.called("GET /techniques")).toHaveLength(2);
  });
});
