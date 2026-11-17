import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { latestToast, mockApi, renderPage, reply, type ApiCall } from "../../test/render";
import type { WorkspaceObservable } from "../types";
import { LinkValueDialog } from "./LinkValueDialog";

const ws = "ws_1";
const from = { id: "obs_domain", value: "cdn-update.example" };

function value(id: string, type: string, v: string, investigations = 1): WorkspaceObservable {
  return {
    id,
    type,
    subtype: null,
    label: "",
    value: v,
    ioc: "unassessed",
    ioc_by_role: null,
    ioc_note: "",
    common: false,
    first_seen: "2026-10-01T00:00:00Z",
    investigations,
  };
}

const team = [
  value("obs_domain", "domain", "cdn-update.example"),
  value("obs_ip", "ip", "203.0.113.44", 2),
  value("obs_ip2", "ip", "203.0.113.45"),
];

/** The team's values whose value has the search in it, as the API answers. */
const search = (call: ApiCall) => team.filter((o) => o.value.includes(call.query.get("q") ?? ""));

function open(extra: Record<string, unknown> = {}) {
  const api = mockApi({ "GET /workspaces/:ws/observables": search, ...extra });
  const onClose = vi.fn();
  const onLinked = vi.fn();
  renderPage(<LinkValueDialog wsId={ws} from={from} onClose={onClose} onLinked={onLinked} />);
  return { api, onClose, onLinked };
}

const searchBox = (): HTMLElement => screen.getByRole("textbox", { name: "The other value" });

describe("Link to another value", () => {
  it("opens with the focus in the search, and searches from the second character on", async () => {
    const { api } = open();
    expect(searchBox()).toHaveFocus();

    fireEvent.change(searchBox(), { target: { value: "2" } });
    await new Promise((r) => setTimeout(r, 400));
    expect(api.called(`GET /workspaces/${ws}/observables`)).toHaveLength(0);

    fireEvent.change(searchBox(), { target: { value: "20" } });
    await waitFor(() => expect(api.called(`GET /workspaces/${ws}/observables`)).toHaveLength(1));
  });

  it("lists the first 20 matches and says there are more", async () => {
    const many = Array.from({ length: 30 }, (_, i) => value(`obs_m${i}`, "ip", `198.51.100.${i}`));
    mockApi({ "GET /workspaces/:ws/observables": many });
    renderPage(<LinkValueDialog wsId={ws} from={from} onClose={vi.fn()} onLinked={vi.fn()} />);

    fireEvent.change(searchBox(), { target: { value: "198.51" } });

    expect(await screen.findByText("The first 20 of 30; type more of the value to narrow them.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /198\.51\.100\./ })).toHaveLength(20);
  });

  it("finds the other value among the team's values, leaving out the one it starts from", async () => {
    open();
    expect(screen.getByText("Type part of the value to find it among the team's values.")).toBeInTheDocument();

    fireEvent.change(searchBox(), { target: { value: "203.0" } });

    expect(await screen.findByRole("button", { name: /203\.0\.113\.44/ })).toHaveTextContent("on 2 boards");
    expect(screen.getByRole("button", { name: /203\.0\.113\.45/ })).toHaveTextContent("on 1 board");
    fireEvent.change(searchBox(), { target: { value: "cdn-update" } });
    expect(await screen.findByText("None of the team's values match “cdn-update”.")).toBeInTheDocument();
  });

  it("records how the two are linked, with a note, and says so", async () => {
    const { api, onClose, onLinked } = open({ "POST /observables/:id/relations": { id: 7 } });
    const link = screen.getByRole("button", { name: "Link them" });
    expect(link).toBeDisabled();

    fireEvent.change(screen.getByRole("combobox", { name: "How they are linked" }), {
      target: { value: "related_to" },
    });
    fireEvent.change(searchBox(), { target: { value: "203.0" } });
    fireEvent.click(await screen.findByRole("button", { name: /203\.0\.113\.44/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Why you think so (optional)" }), {
      target: { value: "Same TLS certificate" },
    });
    // the sentence it will record, under the search
    expect(document.querySelector(".rel-preview")).toHaveTextContent("cdn-update.example is related to 203.0.113.44");
    fireEvent.click(link);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.called(`POST /observables/${from.id}/relations`)[0]?.body).toEqual({
      to_id: "obs_ip",
      verb: "related_to",
      note: "Same TLS certificate",
    });
    expect(onLinked).toHaveBeenCalledWith("cdn-update.example is related to 203.0.113.44");
  });

  it("stays open and says why when the link is refused", async () => {
    const { onClose, onLinked } = open({
      "POST /observables/:id/relations": reply(422, { detail: "Relate two different observables in one workspace" }),
    });
    fireEvent.change(searchBox(), { target: { value: "203.0" } });
    fireEvent.click(await screen.findByRole("button", { name: /203\.0\.113\.44/ }));

    fireEvent.click(screen.getByRole("button", { name: "Link them" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Relate two different observables in one workspace"));
    expect(onClose).not.toHaveBeenCalled();
    expect(onLinked).not.toHaveBeenCalled();
  });
});
