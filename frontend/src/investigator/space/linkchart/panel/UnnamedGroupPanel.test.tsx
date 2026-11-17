import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Campaign } from "@shared/types";
import { failOnce, nth, reply } from "../../../../test/render";
import type { ChartCtx } from "../chartCtx";
import {
  boardNo,
  campaignOf,
  ctxFor,
  recordedChart,
  renderAsLee,
  threatActors,
  unnamedGroup,
  wsId,
} from "../chartTestKit";
import { GroupPanel } from "./GroupPanel";

const data = recordedChart();
const g = unnamedGroup(data);
const created: Campaign = { ...campaignOf(data), id: "cmp_new", name: "VPN spray to a service account" };
const createPath = `POST /workspaces/${wsId}/campaigns`;
const sprayer = nth(threatActors, 2);

function renderGroup(o: Partial<ChartCtx> = {}, routes: Record<string, unknown> = {}) {
  const ctx = ctxFor(recordedChart(), o);
  const vg = ctx.view.groups.find((x) => x.id === g.id)!;
  return {
    ...renderAsLee(<GroupPanel ctx={ctx} g={vg} />, { "POST /workspaces/:ws/campaigns": created, ...routes }),
    ctx,
  };
}

const nameField = () => screen.getByRole("textbox", { name: "Campaign name" });
const nameIt = () => fireEvent.click(screen.getByRole("button", { name: "Name it and draft a theory" }));

describe("unnamed group panel", () => {
  it("says why the threat actors could not load, and can still name the group", async () => {
    renderGroup({}, { "GET /threat-actors": reply(500, { detail: "Actors are offline" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the threat actors");
    expect(error).toHaveTextContent("Actors are offline");
    expect(screen.queryByRole("combobox", { name: "Suspected actor (optional)" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Name it and draft a theory" })).toBeEnabled();
  });

  it("loads the threat actors again on Try again", async () => {
    renderGroup({}, { "GET /threat-actors": failOnce(threatActors) });

    fireEvent.click(within(await screen.findByTestId("load-error")).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: sprayer.name })).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("says how many boards are connected, and through what", () => {
    renderGroup();

    expect(screen.getByRole("heading", { name: "Unnamed group" })).toBeInTheDocument();
    expect(screen.getByText(/2 boards are connected through 192.0.2.200, d.ortiz/)).toBeInTheDocument();
  });

  it("names the group as a campaign with a suspected actor and a confidence, and opens it", async () => {
    const { api, ctx } = renderGroup();
    await screen.findByRole("option", { name: sprayer.name });

    fireEvent.change(nameField(), { target: { value: "  VPN spray to a service account " } });
    fireEvent.change(screen.getByRole("combobox", { name: "Suspected actor (optional)" }), {
      target: { value: sprayer.id },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Likely" }));
    nameIt();

    expect(await screen.findByText(`Named: ${created.name}`)).toBeInTheDocument();
    expect(api.called(createPath)[0]?.body).toEqual({
      name: "VPN spray to a service account",
      board_ids: g.board_ids,
      confidence: "likely",
      threat_actor_id: sprayer.id,
      draft: true,
    });
    expect(ctx.refresh).toHaveBeenCalled();
    expect(ctx.select).toHaveBeenCalledWith({ kind: "group", id: created.id });
  });

  it("names a campaign as suspected, with no actor, unless told otherwise", async () => {
    const { api } = renderGroup();

    fireEvent.change(nameField(), { target: { value: "Kerberoasting" } });
    nameIt();

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
    expect(api.called(createPath)[0]?.body).toMatchObject({ confidence: "suspected", threat_actor_id: null });
  });

  it.each([
    ["no name", ""],
    ["a name of spaces", "   "],
  ])("asks for a name first when given %s", async (_case, value) => {
    const { api } = renderGroup();

    fireEvent.change(nameField(), { target: { value } });
    nameIt();

    // toasts outlive a test, so the same warning may still show from the case before
    expect((await screen.findAllByText("Name the campaign first")).length).toBeGreaterThan(0);
    expect(api.called(createPath)).toHaveLength(0);
  });

  it("says why the group could not be named, and keeps what was typed", async () => {
    const { ctx } = renderGroup(
      {},
      { "POST /workspaces/:ws/campaigns": reply(409, { detail: "These boards are already a campaign" }) },
    );

    fireEvent.change(nameField(), { target: { value: "Kerberoasting" } });
    nameIt();

    expect(await screen.findByText("These boards are already a campaign")).toBeInTheDocument();
    expect(nameField()).toHaveValue("Kerberoasting");
    expect(ctx.select).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Name it and draft a theory" })).toBeEnabled());
  });

  it("focuses the chart on the group and collapses it", () => {
    const { ctx } = renderGroup();

    fireEvent.click(screen.getByRole("button", { name: "Focus" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));

    expect(ctx.focus).toHaveBeenCalledWith({ kind: "group", id: g.id });
    expect(ctx.setCollapsed).toHaveBeenCalledWith(g.id, true);
  });

  it("expands a collapsed group", () => {
    const ctx = ctxFor(recordedChart(), { settings: { collapsed: new Set([g.id]) } });
    renderAsLee(<GroupPanel ctx={ctx} g={ctx.view.groups.find((x) => x.id === g.id)!} />);

    fireEvent.click(screen.getByRole("button", { name: "Expand" }));

    expect(ctx.setCollapsed).toHaveBeenCalledWith(g.id, false);
  });

  it("opens one of the group's boards", () => {
    const { ctx } = renderGroup();

    fireEvent.click(screen.getByRole("button", { name: /^#4/ }));

    expect(ctx.select).toHaveBeenCalledWith({ kind: "board", id: boardNo(data, 4).id });
  });

  it("offers no naming in the past", () => {
    renderGroup({ readOnly: true });

    expect(screen.queryByRole("textbox", { name: "Campaign name" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Focus" })).toBeInTheDocument();
  });
});
