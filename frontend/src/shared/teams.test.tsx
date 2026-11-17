import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { mockApi, nth, renderPage, reply } from "../test/render";
import teams from "../test/fixtures/api/teams.json";
import { TEAM_PALETTE } from "./palettes";
import { TeamBadge, teamColor } from "./teams";

const blue1 = nth(teams, 0);
const blue2 = nth(teams, 1);

describe("teamColor", () => {
  it.each([
    ["the first slot", 0, TEAM_PALETTE[0]],
    ["the last slot", TEAM_PALETTE.length - 1, TEAM_PALETTE[TEAM_PALETTE.length - 1]],
    ["the slot past the palette, wrapping to the first", TEAM_PALETTE.length, TEAM_PALETTE[0]],
    ["a slot further on", TEAM_PALETTE.length + 2, TEAM_PALETTE[2]],
    ["no slot", null, TEAM_PALETTE[0]],
    ["a missing slot", undefined, TEAM_PALETTE[0]],
  ])("colours %s", (_case, slot, colour) => {
    expect(teamColor(slot)).toBe(colour);
  });
});

describe("TeamBadge", () => {
  it("shows a team it is given in the team's colour, with its report code", () => {
    mockApi({});

    renderPage(<TeamBadge team={blue2} />);

    const badge = screen.getByText(blue2.name);
    expect(badge).toHaveStyle({ background: teamColor(blue2.color) });
    expect(badge).toHaveAttribute("title", expect.stringContaining(`team code ${blue2.code}`));
    expect(badge).toHaveAttribute("title", expect.stringContaining(`${blue2.code}-T1`));
  });

  it("looks up a team by its workspace", async () => {
    const http = mockApi({ "GET /teams": teams });

    renderPage(<TeamBadge workspaceId={blue1.id} name="loading name" />);

    expect(await screen.findByText(blue1.name)).toHaveStyle({ background: teamColor(blue1.color) });
    expect(http.called("GET /teams")).toHaveLength(1);
  });

  it("prefers the team it is given to the one its workspace names", async () => {
    mockApi({ "GET /teams": teams });

    renderPage(
      <>
        <TeamBadge team={blue1} workspaceId={blue2.id} />
        <TeamBadge workspaceId={blue1.id} name="until the teams load" />
      </>,
    );

    await waitFor(() => expect(screen.getAllByText(blue1.name)).toHaveLength(2)); // the teams have loaded
    expect(screen.queryByText(blue2.name)).not.toBeInTheDocument();
  });

  it("shows the plain name while the teams load", () => {
    mockApi({ "GET /teams": () => new Promise(() => undefined) });

    renderPage(<TeamBadge workspaceId={blue1.id} name={blue1.name} />);

    expect(screen.getByText(blue1.name)).toHaveClass("team-badge", "plain");
  });

  it("keeps the plain name when the teams can't be loaded", async () => {
    const http = mockApi({ "GET /teams": reply(500, { detail: "Database is down" }) });

    renderPage(<TeamBadge workspaceId={blue1.id} name={blue1.name} />);

    await waitFor(() => expect(http.called("GET /teams")).toHaveLength(1));
    expect(screen.getByText(blue1.name)).toHaveClass("plain");
  });

  it("shows the plain name for a workspace the viewer can't see", async () => {
    const http = mockApi({ "GET /teams": [blue2] });

    renderPage(<TeamBadge workspaceId={blue1.id} name="Another team" />);

    await waitFor(() => expect(http.called("GET /teams")).toHaveLength(1));
    expect(screen.getByText("Another team")).toHaveClass("plain");
  });

  it("shows nothing without a team or a name", () => {
    mockApi({ "GET /teams": () => new Promise(() => undefined) });

    const { container } = renderPage(<TeamBadge workspaceId={blue1.id} />);

    expect(container.querySelector(".team-badge")).toBeNull();
  });

  it.each([
    ["sm", false],
    ["md", true],
  ] as const)("comes in the %s size", (size, large) => {
    mockApi({});

    renderPage(<TeamBadge team={blue1} size={size} className="extra" />);

    expect(screen.getByText(blue1.name)).toHaveClass("team-badge", "extra");
    expect(screen.getByText(blue1.name).classList.contains("md")).toBe(large);
  });
});
