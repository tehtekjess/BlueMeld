import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Me } from "@shared/types";
import { DEFAULT_LABELS, makeMe, mockApi, nth, renderPage, reply } from "../test/render";
import bulletins from "../test/fixtures/api/workspace-bulletins.json";
import board from "../test/fixtures/api/investigation.json";
import meInvestigator from "../test/fixtures/api/me-investigator.json";
import { BulletinsPage } from "./BulletinsPage";

describe("bulletins", () => {
  it("opens the board someone already started from the bulletin (regression: a second board)", async () => {
    const api = mockApi({
      "GET /workspaces/:ws/bulletins": bulletins,
      "POST /bulletins/:id/start-investigation": { ...board, existing: true },
    });
    renderPage(<BulletinsPage />, { path: "/w/:wsId/bulletins", url: "/w/ws_1/bulletins" });
    fireEvent.click(await screen.findByRole("button", { name: /^Start investigation from this/ }));
    expect(
      await screen.findByText(`#${board.investigation.number} was already started from this bulletin; opening it`),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("navigated-away")).toBeInTheDocument());
    expect(api.called(`POST /bulletins/${nth(bulletins, 0).id}/start-investigation`)[0]?.body).toEqual({
      workspace_id: "ws_1",
    });
  });

  it("shows a failed load as an error, not as 'No bulletins yet'", async () => {
    mockApi({ "GET /workspaces/:ws/bulletins": reply(500, { detail: "Database is down" }) });
    renderPage(<BulletinsPage />, { path: "/w/:wsId/bulletins", url: "/w/ws_1/bulletins" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Database is down");
    expect(screen.queryByText(/yet/)).not.toBeInTheDocument();
  });
});

// The recorded bulletin (not yet started from), and the demo investigator, whose organization
// calls bulletins "Advisories" and the Intel cell the "Fusion cell".
const bulletin = nth(bulletins, 0);
const indicator = nth(bulletin.indicators, 0);
const demoMe = meInvestigator as Me;
const wsId = nth(demoMe.workspaces, 0).id;
const never = () => new Promise(() => undefined);

function page(routes: Record<string, unknown> = {}, me: Me = makeMe()) {
  const api = mockApi({ "GET /workspaces/:ws/bulletins": bulletins, ...routes });
  const ws = nth(me.workspaces, 0).id;
  renderPage(<BulletinsPage />, { me, path: "/w/:wsId/bulletins", url: `/w/${ws}/bulletins` });
  return api;
}

const card = async () => (await screen.findByRole("heading", { name: bulletin.title })).closest("article")!;

describe("bulletins page", () => {
  it("shows a spinner while the bulletins load", () => {
    page({ "GET /workspaces/:ws/bulletins": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("tries a failed load again", async () => {
    const api = page({ "GET /workspaces/:ws/bulletins": reply(500, { detail: "Database is down" }) });

    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called("GET /workspaces/ws_1/bulletins")).toHaveLength(2));
  });

  it("says there are none yet, in the organization's words", async () => {
    page({ "GET /workspaces/:ws/bulletins": [] }, demoMe);

    expect(await screen.findByText("No advisories yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Advisories" })).toBeInTheDocument();
    expect(screen.getByText("Releases from the Fusion cell to this blue team.")).toBeInTheDocument();
  });

  it("falls back to the standard names when the organization's labels are blank", async () => {
    const blank = { ...DEFAULT_LABELS, bulletin: "", bulletins: "", intel_cell: "", workspace: "", investigation: "" };
    page({}, makeMe({ org: { labels: blank } }));

    expect(await screen.findByRole("button", { name: "Start investigation from this bulletin" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bulletins" })).toBeInTheDocument();
    expect(screen.getByText("Releases from the Intel cell to this workspace.")).toBeInTheDocument();
  });

  it("shows what a bulletin says, its marking and who it is for", async () => {
    page();

    const article = await card();
    expect(within(article).getByText(`TLP:${bulletin.tlp}`)).toBeInTheDocument();
    expect(within(article).getByText(`For: ${bulletin.target_class}`)).toBeInTheDocument();
    expect(within(article).getByText(bulletin.body)).toBeInTheDocument();
    expect(within(article).getByText("What to look for.").parentElement).toHaveTextContent(bulletin.what_to_look_for);
  });

  it("links the bulletin's techniques to the ATT&CK pages", async () => {
    page();

    const link = within(await card()).getByRole("link", { name: nth(bulletin.technique_ids, 0) });
    expect(link).toHaveAttribute("href", `/w/ws_1/attack/${nth(bulletin.technique_ids, 0)}`);
  });

  it("lists the released indicators with their type, value and note", async () => {
    page();

    const row = within(await card())
      .getByText(indicator.value)
      .closest("tr")!;
    expect(within(row).getByText("IP address")).toHaveAttribute("title", "IPv4");
    expect(row).toHaveTextContent(indicator.note);
  });

  it("reads an indicator in the older shape, with a kind instead of a type", async () => {
    const older = { value: "evil.example", kind: "domain", note: "C2" };
    page({ "GET /workspaces/:ws/bulletins": [{ ...bulletin, indicators: [older] }] });

    const row = within(await card())
      .getByText("evil.example")
      .closest("tr")!;
    expect(within(row).getByText("Domain")).toBeInTheDocument();
  });

  it("leaves out the parts a bulletin doesn't have", async () => {
    const bare = { ...bulletin, target_class: null, body: "", what_to_look_for: "", technique_ids: [], indicators: [] };
    page({ "GET /workspaces/:ws/bulletins": [bare] });

    const article = await card();
    expect(within(article).queryByText(/^For:/)).not.toBeInTheDocument();
    expect(within(article).queryByText("What to look for.")).not.toBeInTheDocument();
    expect(within(article).queryByText("Techniques")).not.toBeInTheDocument();
    expect(within(article).queryByText("Released indicators")).not.toBeInTheDocument();
  });

  it("opens the board already started from a bulletin instead of offering to start one", async () => {
    const started = { ...bulletin, investigation: { id: board.investigation.id, number: board.investigation.number } };
    page({ "GET /workspaces/:ws/bulletins": [started] });

    const link = within(await card()).getByRole("link", {
      name: `Open #${board.investigation.number}, started from this`,
    });
    expect(link).toHaveAttribute("href", `/w/ws_1/i/${board.investigation.id}`);
    expect(screen.queryByRole("button", { name: /^Start/ })).not.toBeInTheDocument();
  });

  it("starts a new board from a bulletin and opens it", async () => {
    const api = page({ "POST /bulletins/:id/start-investigation": board });

    fireEvent.click(await screen.findByRole("button", { name: "Start investigation from this bulletin" }));
    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
    expect(api.called(`POST /bulletins/${bulletin.id}/start-investigation`)).toHaveLength(1);
    expect(screen.queryByText(/already started/)).not.toBeInTheDocument();
  });

  it("stays on the page and says why when a board can't be started", async () => {
    page({
      "POST /bulletins/:id/start-investigation": reply(403, { detail: "Only the team's members may start one" }),
    });

    fireEvent.click(await screen.findByRole("button", { name: "Start investigation from this bulletin" }));
    expect(await screen.findByText("Only the team's members may start one")).toBeInTheDocument();
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start investigation from this bulletin" })).toBeEnabled();
  });

  it("remembers the bulletins as seen in this browser", async () => {
    page({}, demoMe);

    await card();
    expect(JSON.parse(localStorage.getItem(`bluemeld.seen.${wsId}`)!)).toEqual([bulletin.id]);
  });

  it("still shows the bulletins when the browser blocks storage", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    page();

    expect(await card()).toBeInTheDocument();
  });
});
