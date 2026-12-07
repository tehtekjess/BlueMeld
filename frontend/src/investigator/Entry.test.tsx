import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { failOnce, makeMe, mockApi, renderPage, reply } from "../test/render";
import { BoardRedirect, Home } from "./Entry";
import board from "../test/fixtures/api/investigation.json";

const inv = board.investigation;
const blue1 = { id: "ws_blue1", name: "Blue team 1", slug: "blue-1", code: "BLUE1", roles: ["investigator"] };
const blue2 = { id: "ws_blue2", name: "Blue team 2", slug: "blue-2", code: "BLUE2", roles: ["lead"] };
const member = makeMe({ workspaces: [blue1, blue2] });

/** Where the entry routes sent the browser. */
function Landed() {
  const { pathname, search } = useLocation();
  return <p data-testid="landed">{pathname + search}</p>;
}

/** The investigator area's routes, with every workspace page standing in as `Landed`. */
function EntryRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/i/:invId" element={<BoardRedirect />} />
      <Route path="/w/:wsId/*" element={<Landed />} />
      <Route path="*" element={<Home />} />
    </Routes>
  );
}

function openAt(url: string, me = member) {
  renderPage(<EntryRoutes />, { me, path: "/*", url });
}

describe("investigator entry: a board link", () => {
  it("opens the board inside its workspace, keeping ?ttp= and ?system=", async () => {
    mockApi({ "GET /investigations/:id": board });

    openAt(`/i/${inv.id}?ttp=ttp_1&system=sys_1`);

    expect(await screen.findByTestId("landed")).toHaveTextContent(
      `/w/${inv.workspace_id}/i/${inv.id}?ttp=ttp_1&system=sys_1`,
    );
  });

  it("says it is opening the board while it looks it up", () => {
    mockApi({ "GET /investigations/:id": () => new Promise(() => undefined) });

    openAt(`/i/${inv.id}`);

    expect(screen.getByText("Opening…")).toBeInTheDocument();
  });

  it("says an unknown or invisible investigation is not found", async () => {
    mockApi({ "GET /investigations/:id": reply(404, { detail: "The investigation was not found" }) });

    openAt("/i/inv_unknown");

    expect(await screen.findByText("Investigation not found.")).toBeInTheDocument();
    expect(screen.queryByTestId("landed")).not.toBeInTheDocument();
  });

  it("says why the lookup failed, with Try again, when it is no 404 (regression W2-FA T2#12: it said 'not found')", async () => {
    const api = mockApi({ "GET /investigations/:id": failOnce(board, reply(503, { detail: "The server is busy" })) });
    openAt(`/i/${inv.id}`);

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not open the investigation");
    expect(error).toHaveTextContent("The server is busy");
    expect(screen.queryByText("Investigation not found.")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("landed")).toHaveTextContent(`/w/${inv.workspace_id}/i/${inv.id}`);
    expect(api.called(`GET /investigations/${inv.id}`)).toHaveLength(2);
  });
});

describe("investigator entry: home", () => {
  it("opens the plan of the workspace this browser visited last", () => {
    localStorage.setItem("bluemeld.ws", blue2.id);

    openAt("/");

    expect(screen.getByTestId("landed").textContent).toBe(`/w/${blue2.id}/plan`);
  });

  it("opens the plan of the user's first workspace when the one visited last is no longer theirs", () => {
    localStorage.setItem("bluemeld.ws", "ws_gone");

    openAt("/");

    expect(screen.getByTestId("landed").textContent).toBe(`/w/${blue1.id}/plan`);
  });

  it("opens the first workspace's plan on a first visit", () => {
    openAt("/");

    expect(screen.getByTestId("landed").textContent).toBe(`/w/${blue1.id}/plan`);
  });

  it("sends an unknown path to the home workspace's plan", () => {
    localStorage.setItem("bluemeld.ws", blue2.id);

    openAt("/somewhere/else");

    expect(screen.getByTestId("landed").textContent).toBe(`/w/${blue2.id}/plan`);
  });

  it("tells a user with no workspace that they are not a member of any, in the organization's words", () => {
    openAt("/", makeMe({ workspaces: [], org: { labels: { ...member.org.labels, workspace: "Blue team" } } }));

    expect(screen.getByText("You are not a member of any blue team yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("landed")).not.toBeInTheDocument();
  });
});
