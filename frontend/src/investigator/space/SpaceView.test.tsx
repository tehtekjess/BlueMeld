import type { ReactElement } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { makeMe, mockApi, renderPage } from "../../test/render";
import { SpaceView } from "./SpaceView";

// The three views are heavy; stand-ins that can open and close a replay are enough here.
vi.mock("./ListView", () => ({ ListView: () => <div>the list</div> }));
vi.mock("./LinkChartView", () => ({ LinkChartView: () => <div>the mind map</div> }));
vi.mock("./NetworkMapView", () => ({
  NetworkMapView: ({ onReplayChange }: { onReplayChange?: (open: boolean) => void }) => (
    <div>
      the network map
      <button onClick={() => onReplayChange?.(true)}>Open replay</button>
      <button onClick={() => onReplayChange?.(false)}>Close replay</button>
    </div>
  ),
}));

/** The space at `url`, with the current location shown so a test can read it. */
function renderSpace(url: string, me = makeMe()) {
  mockApi({});
  function Space(): ReactElement {
    const l = useLocation();
    return (
      <>
        <SpaceView />
        <output aria-label="Location">{l.pathname + l.search}</output>
      </>
    );
  }
  renderPage(
    <Routes>
      <Route path="/w/:wsId" element={<Space />} />
    </Routes>,
    { me, path: "*", url },
  );
}

const location = () => screen.getByRole("status", { name: "Location" });

describe("investigation space", () => {
  it("switches views with 1, 2 and 3", () => {
    mockApi({});
    renderPage(<SpaceView />, { path: "/w/:wsId", url: "/w/ws_1?view=map" });
    fireEvent.keyDown(window, { key: "2" });
    expect(screen.getByText("the mind map")).toBeInTheDocument();
  });

  it("turns the view keys and N off while a replay is open (regression: 1 unmounted the replay)", () => {
    mockApi({});
    renderPage(<SpaceView />, { path: "/w/:wsId", url: "/w/ws_1?view=map" });
    fireEvent.click(screen.getByRole("button", { name: "Open replay" }));
    fireEvent.keyDown(window, { key: "1" });
    fireEvent.keyDown(window, { key: "n" });
    expect(screen.getByText("the network map")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close replay" }));
    fireEvent.keyDown(window, { key: "1" });
    expect(screen.getByText("the list")).toBeInTheDocument();
  });

  it("shows the list with no view in the URL", () => {
    renderSpace("/w/ws_1");

    expect(screen.getByText("the list")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "List" })).toHaveAttribute("aria-selected", "true");
  });

  it.each([
    ["Mind map", "the mind map", "/w/ws_1?view=mindmap"],
    ["Network map", "the network map", "/w/ws_1?view=map"],
  ])("switches to the %s and keeps it in the URL", (tab, shown, url) => {
    renderSpace("/w/ws_1");

    fireEvent.click(screen.getByRole("tab", { name: tab }));

    expect(screen.getByText(shown)).toBeInTheDocument();
    expect(location()).toHaveTextContent(url);
  });

  it("drops the view from the URL for the list, keeping the rest", () => {
    renderSpace("/w/ws_1?view=map&focus=sys_1");

    fireEvent.keyDown(window, { key: "1" });

    expect(screen.getByText("the list")).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/w\/ws_1\?focus=sys_1$/);
  });

  it("switches to the network map with 3", () => {
    renderSpace("/w/ws_1");

    fireEvent.keyDown(window, { key: "3" });

    expect(screen.getByText("the network map")).toBeInTheDocument();
  });

  it("shows the list for a view it doesn't know (regression KD-40)", () => {
    renderSpace("/w/ws_1?view=kanban");

    expect(screen.getByText("the list")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "List" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("investigation space with advanced tools hidden", () => {
  const simple = makeMe({ user: { show_advanced_tools: false } });
  const moreViews = () => screen.getByRole("button", { name: "More views" });

  it("offers the list and the network map, with the mind map behind More views", () => {
    renderSpace("/w/ws_1", simple);

    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["List", "Network map"]);
    fireEvent.click(moreViews());
    fireEvent.click(screen.getByRole("button", { name: "Mind map" }));

    expect(screen.getByText("the mind map")).toBeInTheDocument();
    expect(location()).toHaveTextContent("/w/ws_1?view=mindmap");
  });

  it("shows the mind map as the chosen view while it is open", () => {
    renderSpace("/w/ws_1?view=mindmap", simple);

    expect(screen.getByRole("tab", { name: "Mind map" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", { name: "More views" })).not.toBeInTheDocument();
  });

  it("keeps the 2 key opening the mind map", () => {
    renderSpace("/w/ws_1", simple);

    fireEvent.keyDown(window, { key: "2" });

    expect(screen.getByText("the mind map")).toBeInTheDocument();
  });

  it("shows no More views with advanced tools shown", () => {
    renderSpace("/w/ws_1");

    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["List", "Mind map", "Network map"]);
    expect(screen.queryByRole("button", { name: "More views" })).not.toBeInTheDocument();
  });
});

describe("new investigation from the space", () => {
  it.each([
    ["the New button", () => fireEvent.click(screen.getByRole("button", { name: /^New investigation/ }))],
    ["N", () => fireEvent.keyDown(window, { key: "n" })],
  ])("opens the dialog with %s, and closes it on Cancel", (_case, open) => {
    renderSpace("/w/ws_1");

    open();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "New investigation" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("names the button in the organization's words", () => {
    renderSpace("/w/ws_1", makeMe({ org: { labels: { ...makeMe().org.labels, investigation: "Case" } } }));

    expect(screen.getByRole("button", { name: /^New case/ })).toBeInTheDocument();
  });
});
