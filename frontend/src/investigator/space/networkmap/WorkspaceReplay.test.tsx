import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { plural } from "@shared/format";
import type { Keyframes } from "@shared/types";
import { failOnce, mockApi, nth, renderPage, reply } from "../../../test/render";
import replay from "../../../test/fixtures/api/workspace-replay.json";
import { me, recordedInvestigations, wsId } from "./mapTestKit";
import { WorkspaceReplay } from "./WorkspaceReplay";

// The player draws a network map with d3; the fake records its calls instead.
vi.mock("@shared/map/NetworkCanvas", async () => ({
  NetworkCanvas: (await import("./fakeMapCanvasTestKit")).FakeMapCanvas,
}));

const b5 = recordedInvestigations.find((i) => i.number === 5)!;
const b1 = recordedInvestigations.find((i) => i.number === 1)!;
/** The team's boards, #5 without any events yet. */
const boards = recordedInvestigations.map((i) => (i.id === b5.id ? { ...i, event_count: 0 } : i));

function renderReplay(routes: Record<string, unknown> = {}) {
  const onClose = vi.fn();
  const api = mockApi({ "GET /workspaces/:ws/investigations": boards, "GET /replay": replay, ...routes });
  renderPage(<WorkspaceReplay wsId={wsId} onClose={onClose} />, { me });
  return { api, onClose };
}

/** The query of each replay asked for, as an object. */
const asked = (api: ReturnType<typeof renderReplay>["api"]) =>
  api.called("GET /replay").map((c) => Object.fromEntries(c.query.entries()));
const load = () => fireEvent.click(screen.getByRole("button", { name: "Load replay" }));

describe("workspace replay", () => {
  it("loads the whole workspace as soon as it opens", async () => {
    const { api } = renderReplay();

    expect(await screen.findByText("Blue team replay (draft)")).toBeInTheDocument();
    expect(asked(api)).toEqual([{ scope: "workspace", workspace_id: wsId }]);
  });

  it("replays a date range of the workspace, whole days in UTC", async () => {
    const { api } = renderReplay();
    await screen.findByText("Blue team replay (draft)");

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-21" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-09-23" } });
    load();

    await waitFor(() => expect(asked(api)).toHaveLength(2));
    expect(nth(asked(api), 1)).toEqual({
      scope: "workspace",
      workspace_id: wsId,
      from: "2026-09-21T00:00:00Z",
      to: "2026-09-23T23:59:59.999999Z", // the day's last instant (regression W2-FA T2#13: its last second was left out)
    });
  });

  it("offers only the boards with events, and needs one before loading", async () => {
    renderReplay();
    await screen.findByText("Blue team replay (draft)");

    fireEvent.click(screen.getByRole("tab", { name: "One board" }));

    expect(
      await screen.findByRole("option", { name: `#1 ${b1.title} (${b1.event_count} events)` }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: new RegExp(`^#5 `) })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load replay" })).toBeDisabled();
  });

  it("names the board picker for screen readers (regression: it had no label)", async () => {
    renderReplay();
    await screen.findByText("Blue team replay (draft)");

    fireEvent.click(screen.getByRole("tab", { name: "One board" }));

    expect(screen.getByRole("combobox", { name: "Board to replay" })).toHaveDisplayValue("Pick a board…");
  });

  it("says why the boards could not load, instead of an empty picker", async () => {
    renderReplay({ "GET /workspaces/:ws/investigations": reply(500, { detail: "Boards are offline" }) });
    await screen.findByText("Blue team replay (draft)");

    fireEvent.click(screen.getByRole("tab", { name: "One board" }));

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the boards");
    expect(error).toHaveTextContent("Boards are offline");
    expect(screen.queryByRole("combobox", { name: "Board to replay" })).not.toBeInTheDocument();
  });

  it("loads the boards again on Try again", async () => {
    renderReplay({ "GET /workspaces/:ws/investigations": failOnce(boards) });
    await screen.findByText("Blue team replay (draft)");
    fireEvent.click(screen.getByRole("tab", { name: "One board" }));

    fireEvent.click(within(await screen.findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    const picker = await screen.findByRole("combobox", { name: "Board to replay" });
    expect(
      within(picker).getByRole("option", { name: `#1 ${b1.title} (${plural(b1.event_count ?? 0, "event")})` }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("counts a board's one event as '1 event' (regression: '1 events')", async () => {
    const one = boards.map((i) => (i.id === b1.id ? { ...i, event_count: 1 } : i));
    renderReplay({ "GET /workspaces/:ws/investigations": one });
    await screen.findByText("Blue team replay (draft)");

    fireEvent.click(screen.getByRole("tab", { name: "One board" }));

    expect(await screen.findByRole("option", { name: `#1 ${b1.title} (1 event)` })).toBeInTheDocument();
  });

  it.each([
    ["One board", "investigation", "Board replay (draft)"],
    ["Campaign", "campaign", "Campaign replay (draft)"],
  ])("replays %s from a board", async (tab, scope, title) => {
    const { api } = renderReplay();
    await screen.findByText("Blue team replay (draft)");

    fireEvent.click(screen.getByRole("tab", { name: tab }));
    fireEvent.change(screen.getByRole("combobox", { name: "Board to replay" }), { target: { value: b1.id } });
    load();

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(nth(asked(api), 1)).toEqual({ scope, investigation_id: b1.id });
  });

  it("says when there are no events in the scope", async () => {
    renderReplay({ "GET /replay": { ...(replay as unknown as Keyframes), steps: [] } });

    expect(await screen.findByText("No events in this scope")).toBeInTheDocument();
  });

  it("says why a replay could not load, and waits for a choice", async () => {
    renderReplay({ "GET /replay": reply(500, { detail: "The replay service is down" }) });

    expect(await screen.findByText("The replay service is down")).toBeInTheDocument();
    expect(screen.getByText("Choose what to replay")).toBeInTheDocument();
  });

  it("goes back to the map", () => {
    const { onClose } = renderReplay();

    fireEvent.click(screen.getByRole("button", { name: "Back to the map" }));

    expect(onClose).toHaveBeenCalled();
  });
});
