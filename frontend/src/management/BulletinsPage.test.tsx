import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../test/render";
import { BulletinsPage } from "./BulletinsPage";
import { useAcks } from "./data";
import { me, toasts, withLabels } from "./managementTestKit";
import bulletins from "../test/fixtures/api/management-bulletins.json";
import type { Bulletin, Me } from "@shared/types";

const recorded = bulletins[0]! as Bulletin;
const acked: Bulletin = {
  ...recorded,
  id: `${recorded.id}_acked`,
  title: "Password spraying against VPN portals",
  acknowledged: true,
  // an indicator recorded before indicators had a type: only its kind
  indicators: [{ type: "", kind: "ip", subtype: null, value: "192.0.2.10" }],
  source_note: "Partner CERT",
  what_to_look_for: "",
  target_class: "",
};

function open(rows: unknown, routes: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({ "GET /management/bulletins": rows, ...routes });
  renderPage(<BulletinsPage />, { me: who, path: "/bulletins" });
  return api;
}

const card = (title: string) => screen.getByRole("heading", { name: title }).closest("article")!;

/** The bulletins page while something else on screen reads the acknowledgements (as the actor page does). */
function BulletinsWithAcks(): ReactElement {
  useAcks();
  return <BulletinsPage />;
}

describe("Management bulletins", () => {
  it("shows a bulletin with what to look for, its techniques and its target", async () => {
    open([recorded]);
    await screen.findByRole("heading", { name: recorded.title });
    expect(screen.getByRole("heading", { name: "Advisories" })).toBeInTheDocument();
    expect(screen.getByText("Released by the Fusion cell to the blue teams.")).toBeInTheDocument();
    const article = card(recorded.title);
    expect(article).toHaveTextContent(recorded.body);
    expect(within(article).getByText("What to look for")).toBeInTheDocument();
    expect(article).toHaveTextContent(recorded.what_to_look_for);
    expect(within(article).getByText(recorded.target_class)).toBeInTheDocument();
    expect(recorded.technique_ids.map((t) => within(article).getByText(t))).toHaveLength(recorded.technique_ids.length);
  });

  it("shows the released indicators on request", async () => {
    const user = userEvent.setup({ delay: null });
    open([recorded]);
    const toggle = await screen.findByRole("button", { name: `${recorded.indicators.length} released indicators` });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = within(card(recorded.title)).getAllByRole("listitem");
    expect(list.map((li) => li.textContent)).toEqual(
      recorded.indicators.map((i): unknown => expect.stringContaining(`${i.value} · ${i.note}`)),
    );
    await user.click(toggle);
    expect(within(card(recorded.title)).queryAllByRole("listitem")).toEqual([]);
  });

  it("shows an acknowledged bulletin with one indicator and its source", async () => {
    const user = userEvent.setup({ delay: null });
    open([acked]);
    const article = await screen.findByRole("article");
    expect(within(article).getByText("Acknowledged")).toBeInTheDocument();
    expect(within(article).queryByRole("button", { name: "Acknowledge" })).not.toBeInTheDocument();
    expect(within(article).getByText("Source: Partner CERT")).toBeInTheDocument();
    await user.click(within(article).getByRole("button", { name: "1 released indicator" }));
    expect(within(article).getByRole("listitem")).toHaveTextContent("IP address 192.0.2.10");
    expect(within(article).queryByText("What to look for")).not.toBeInTheDocument();
  });

  it("acknowledges a bulletin", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open([recorded], { "POST /management/bulletins/:id/acknowledge": {} });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    expect(await within(toasts()).findByText("Acknowledged")).toBeInTheDocument();
    expect(api.called(`POST /management/bulletins/${recorded.id}/acknowledge`)[0]?.body).toEqual({});
    await waitFor(() => expect(api.called("GET /management/bulletins")).toHaveLength(2));
  });

  it("reloads this user's acknowledgements after acknowledging a bulletin (regression: they stayed stale)", async () => {
    const user = userEvent.setup({ delay: null });
    const api = mockApi({
      "GET /management/bulletins": [recorded],
      "GET /management/acknowledgements": [],
      "POST /management/bulletins/:id/acknowledge": {},
    });
    renderPage(<BulletinsWithAcks />, { me, path: "/bulletins" });
    await waitFor(() => expect(api.called("GET /management/acknowledgements")).toHaveLength(1));

    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));

    await waitFor(() => expect(api.called("GET /management/acknowledgements")).toHaveLength(2));
  });

  it("says why acknowledging failed and keeps the button", async () => {
    const user = userEvent.setup({ delay: null });
    open([recorded], {
      "POST /management/bulletins/:id/acknowledge": reply(404, { detail: "Bulletin not found" }),
    });
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));
    expect(await within(toasts()).findByText("Bulletin not found")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Acknowledge" })).toBeEnabled();
  });

  it("shows only the bulletins not yet acknowledged", async () => {
    const user = userEvent.setup({ delay: null });
    open([recorded, acked]);
    expect(await screen.findAllByRole("article")).toHaveLength(2);
    await user.click(screen.getByRole("tab", { name: "Not acknowledged" }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: recorded.title })).toBeInTheDocument();
  });

  it("says everything is acknowledged when nothing is left to acknowledge", async () => {
    const user = userEvent.setup({ delay: null });
    open([acked]);
    await screen.findByRole("article");
    await user.click(screen.getByRole("tab", { name: "Not acknowledged" }));
    expect(screen.getByText("Everything is acknowledged")).toBeInTheDocument();
  });

  it("says there are no bulletins yet, in the organization's words", async () => {
    open([], {}, withLabels({ bulletins: "Notices", intel_cell: "CTIA cell", workspaces: "Squadrons" }));
    expect(await screen.findByText("No notices yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Notices" })).toBeInTheDocument();
    expect(screen.getByText("Released by the CTIA cell to the squadrons.")).toBeInTheDocument();
  });

  it("falls back to the default words when the organization has none", async () => {
    open([], {}, withLabels({ bulletins: "", intel_cell: "", workspaces: "" }));
    expect(await screen.findByText("No bulletins yet")).toBeInTheDocument();
    expect(screen.getByText("Released by the Intel cell to the workspaces.")).toBeInTheDocument();
  });

  it("shows a load error with Try again, which loads them again", async () => {
    const user = userEvent.setup({ delay: null });
    const api = open(reply(500, { detail: "Database unavailable" }));
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the advisories");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called("GET /management/bulletins")).toHaveLength(2));
  });

  it("shows a spinner while they load", () => {
    open([]);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});
