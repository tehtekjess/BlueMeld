import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeMe, nth, reply, DEFAULT_LABELS } from "../../test/render";
import type { SystemHub, TTPStatus } from "@shared/types";
import { WS, hubOf, mockSystemsApi, recordedEvents, recordedHub, renderPanel, systemNamed } from "./systemsTestKit";

const hub = recordedHub;
const drawer = (label = hub.label) => screen.findByRole("dialog", { name: `System ${label}` });
const tab = (name: string | RegExp) =>
  within(screen.getByRole("navigation", { name: "System sections" })).getByRole("button", { name });

describe("system drawer: loading", () => {
  it("shows a spinner while the system loads", async () => {
    mockSystemsApi([], { "GET /systems/:id": () => new Promise(() => undefined) });

    renderPanel({ open: hub.id });

    expect(await screen.findByRole("dialog", { name: "System" })).toHaveTextContent("Loading…");
  });

  it("shows a failed load with Try again, which loads it", async () => {
    const load = vi
      .fn()
      .mockReturnValueOnce(reply(500, { detail: "Database is down" }))
      .mockReturnValue(hub);
    mockSystemsApi([], { "GET /systems/:id": load });
    renderPanel({ open: hub.id });
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load this system");
    expect(error).toHaveTextContent("Database is down");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await drawer()).toBeInTheDocument();
  });

  it("says a system that does not exist was not found, and why, without Try again", async () => {
    mockSystemsApi([], { "GET /systems/:id": reply(404, { detail: "No such system in this workspace" }) });

    renderPanel({ open: hub.id });

    expect(await screen.findByText("System not found")).toBeInTheDocument();
    expect(screen.getByText("No such system in this workspace")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("renders nothing when no system is open", () => {
    mockSystemsApi([hub]);

    renderPanel();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("system drawer: header", () => {
  it("names the system and what it is", async () => {
    mockSystemsApi([hub]);

    renderPanel({ open: hub.id });

    const d = await drawer();
    expect(within(d).getByRole("heading", { name: hub.label })).toBeInTheDocument();
    expect(d).toHaveTextContent(`${hub.band} space`);
    expect(d).toHaveTextContent(hub.role);
    expect(within(d).getByTitle(/Linked to the common operating picture/)).toHaveTextContent("COP");
    expect(within(d).queryByTitle(/set by hand/)).not.toBeInTheDocument();
  });

  it.each([
    ["vm", "Virtual machine"],
    ["network_device", "Network device"],
    ["appliance", "appliance"],
  ])("shows a %s system's kind as %s", async (kind, label) => {
    mockSystemsApi([{ ...hub, kind }]);

    renderPanel({ open: hub.id });

    expect(within(await drawer()).getByText(label, { selector: "span" })).toBeInTheDocument();
  });

  it("marks a space set by hand, and leaves out the role and COP link a system lacks", async () => {
    mockSystemsApi([{ ...hub, band: "red", band_locked: true, role: "", cop_system_id: null }]);

    renderPanel({ open: hub.id });

    const d = await drawer();
    expect(within(d).getByTitle("The band was set by hand and stays put when subnets change")).toBeInTheDocument();
    expect(within(d).queryByText("COP")).not.toBeInTheDocument();
    expect(within(d).queryByText(hub.role)).not.toBeInTheDocument();
  });
});

describe("system drawer: sections", () => {
  it("counts the investigations, events and TTP reports on the tabs", async () => {
    mockSystemsApi([hub]);

    renderPanel({ open: hub.id });

    await drawer();
    expect(tab("1 investigation")).toBeInTheDocument();
    expect(tab(`${hub.event_count} events`)).toBeInTheDocument();
    expect(tab(`${hub.ttp_reports.length} TTP reports`)).toBeInTheDocument();
  });

  it("lists the investigations that name the system, linked to their boards", async () => {
    mockSystemsApi([hub]);
    renderPanel({ open: hub.id });
    await drawer();
    const inv = nth(hub.investigations, 0);

    await userEvent.click(tab("1 investigation"));

    const link = screen.getByRole("link", { name: `#${inv.number} ${inv.title}` });
    expect(link).toHaveAttribute("href", `/w/${WS}/i/${inv.id}`);
    expect(link.closest("li")).toHaveTextContent(`${inv.events} events`);
    expect(link.closest("li")).not.toHaveTextContent(inv.status!);
  });

  it("marks an investigation that is no longer open, and one without events", async () => {
    const inv = nth(hub.investigations, 0);
    mockSystemsApi([{ ...hub, investigations: [{ ...inv, status: "closed", events: 0, last_event_at: null }] }]);
    renderPanel({ open: hub.id });
    await drawer();

    await userEvent.click(tab("1 investigation"));

    const row = screen.getByRole("link", { name: `#${inv.number} ${inv.title}` }).closest("li")!;
    expect(within(row).getByText("closed")).toBeInTheDocument();
    expect(row).toHaveTextContent("0 events");
  });

  it("says when no investigation names the system", async () => {
    mockSystemsApi([{ ...hub, investigations: [] }]);
    renderPanel({ open: hub.id });
    await drawer();

    await userEvent.click(tab("0 investigations"));

    expect(screen.getByText("No investigation names this system yet")).toBeInTheDocument();
  });

  it("lists the TTP reports that name the system, with their status and the system's role", async () => {
    mockSystemsApi([hub]);
    renderPanel({ open: hub.id });
    await drawer();
    const t = nth(hub.ttp_reports, 0);

    await userEvent.click(tab(`${hub.ttp_reports.length} TTP reports`));

    const link = screen.getByRole("link", { name: new RegExp(t.title) });
    expect(link).toHaveAttribute("href", `/w/${WS}/i/${t.investigation_id}?ttp=${t.id}`);
    expect(link).toHaveTextContent(t.key);
    expect(link).toHaveTextContent(`${t.attack_id} ${t.technique_name}`);
    expect(link.closest("li")).toHaveTextContent(`Accepted${t.role}`);
  });

  it.each([
    ["draft", "Draft"],
    ["submitted", "Under review"],
    ["intel_review", "Under review"],
    ["with_management", "Under review"],
    ["returned", "Returned"],
    ["withdrawn", "Withdrawn"],
    ["archived", "archived"],
  ])("shows a %s TTP report as %s to the team", async (status, label) => {
    const t = nth(hub.ttp_reports, 0);
    // a status this page does not know yet shows as the server names it
    mockSystemsApi([{ ...hub, ttp_reports: [{ ...t, status: status as TTPStatus }] }]);
    renderPanel({ open: hub.id });
    await drawer();

    await userEvent.click(tab("1 TTP report"));

    expect(screen.getByRole("link", { name: new RegExp(t.title) }).closest("li")).toHaveTextContent(label);
  });

  it("says when no TTP report names the system", async () => {
    mockSystemsApi([{ ...hub, ttp_reports: [] }]);
    renderPanel({ open: hub.id });
    await drawer();

    await userEvent.click(tab("0 TTP reports"));

    expect(screen.getByText("No TTP report names this system yet")).toBeInTheDocument();
  });
});

describe("system drawer: events", () => {
  const vetted = recordedEvents.events.filter((e) => e.vetted);
  const inProgress = recordedEvents.events.filter((e) => e.in_progress);

  it("lists the system's events, each with its investigation and whether a report has vetted it", async () => {
    mockSystemsApi([hub]);
    renderPanel({ open: hub.id, me: makeMe({ org: { labels: { ...DEFAULT_LABELS, management: "Leadership" } } }) });
    await drawer();

    await userEvent.click(tab(`${hub.event_count} events`));

    const inv = nth(recordedEvents.events, 0).investigation;
    expect(await screen.findAllByRole("link", { name: `#${inv.number} ${inv.title}` })).toHaveLength(
      recordedEvents.events.length,
    );
    expect(screen.getAllByTitle("Cited by a report Leadership has")).toHaveLength(vetted.length);
    expect(screen.getAllByTitle("Not yet in a report Leadership has")).toHaveLength(inProgress.length);
  });

  it("opens another system named by an event, and not the one already open", async () => {
    const event = recordedEvents.events.find((e) => e.source?.system_id === hub.id && e.target.label !== hub.label)!;
    const other = systemNamed(event.target.label);
    const api = mockSystemsApi([hub, hubOf(other)]);
    renderPanel({ open: hub.id });
    await drawer();
    await userEvent.click(tab(`${hub.event_count} events`));
    await userEvent.click(nth(await screen.findAllByRole("button", { name: hub.label }), 0));
    expect(api.called(`GET /systems/${other.id}`)).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: other.label }));

    expect(await drawer(other.label)).toBeInTheDocument();
  });

  it("says when no event names the system", async () => {
    mockSystemsApi([hub], { "GET /systems/:id/events": { system: hub, events: [] } });
    renderPanel({ open: hub.id });
    await drawer();

    await userEvent.click(tab(`${hub.event_count} events`));

    expect(await screen.findByText("No events on this system yet")).toBeInTheDocument();
  });

  it("shows events that failed to load with Try again", async () => {
    const events = vi
      .fn()
      .mockReturnValueOnce(reply(503, { detail: "Search is down" }))
      .mockReturnValue(recordedEvents);
    mockSystemsApi([hub], { "GET /systems/:id/events": events });
    renderPanel({ open: hub.id });
    await drawer();
    await userEvent.click(tab(`${hub.event_count} events`));
    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the events");
    expect(error).toHaveTextContent("Search is down");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findAllByTitle(/^Cited by a report/)).toHaveLength(vetted.length);
  });
});

describe("system drawer: merged systems", () => {
  const alias = systemNamed("WKS-FIN-03");
  const aliasRef = { id: alias.id, label: alias.label };

  /** The survivor as the API serves it for the alias's id, until the merge is undone. */
  function mergedApi(survivor: SystemHub, routes: Record<string, unknown> = {}) {
    let current = survivor;
    return mockSystemsApi([], {
      "GET /systems/:id": () => current,
      "POST /systems/:id/unmerge": () => {
        current = hubOf(alias);
        return {};
      },
      ...routes,
    });
  }

  it("says the system opened was merged into this one, and undoing it opens it again", async () => {
    const api = mergedApi({ ...hub, requested_id: alias.id, aliases: [aliasRef] });
    renderPanel({ open: alias.id });
    const d = await drawer();
    const callout = within(d).getByText(alias.label, { selector: "b" }).closest<HTMLElement>("div.callout")!;
    expect(callout).toHaveTextContent(`${alias.label} was merged into this system.`);

    await userEvent.click(within(callout).getByRole("button", { name: "Undo merge" }));

    expect(await screen.findByText(`${alias.label} is its own system again`)).toBeInTheDocument();
    expect(api.called(`POST /systems/${alias.id}/unmerge`)).toHaveLength(1);
    expect(await drawer(alias.label)).toBeInTheDocument();
    expect(screen.queryByText(/was merged into this system/)).not.toBeInTheDocument();
  });

  it("names a merged system it no longer lists as 'the system you opened'", async () => {
    mergedApi({ ...hub, requested_id: alias.id, aliases: [] });
    renderPanel({ open: alias.id });
    await drawer();
    expect(screen.getByText("The system you opened")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Undo merge" }));

    expect(await screen.findByText("Merge undone")).toBeInTheDocument();
  });

  it("lists the systems merged into this one, each of which can be split off again", async () => {
    const earlier = systemNamed("WKS-HR-02");
    const api = mockSystemsApi([{ ...hub, aliases: [{ id: earlier.id, label: earlier.label }] }], {
      "POST /systems/:id/unmerge": {},
    });
    renderPanel({ open: hub.id });
    await drawer();
    expect(screen.getByText("Merged into this system")).toBeInTheDocument();
    expect(screen.queryByText(/was merged into this system/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Undo merge" }));

    expect(await screen.findByText(`${earlier.label} is its own system again`)).toBeInTheDocument();
    expect(api.called(`POST /systems/${earlier.id}/unmerge`)).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: `System ${hub.label}` })).toBeInTheDocument();
  });

  it.each([
    ["the callout", { ...hub, requested_id: alias.id, aliases: [aliasRef] }],
    ["the list", { ...hub, aliases: [aliasRef] }],
  ])(
    "undoes the merge once when Undo merge in %s is clicked again before the system reloads (regression: each click sent it again)",
    async (_where, survivor) => {
      const loads = vi
        .fn()
        .mockReturnValueOnce(survivor)
        .mockReturnValue(new Promise(() => undefined));
      const api = mockSystemsApi([], { "GET /systems/:id": loads, "POST /systems/:id/unmerge": {} });
      renderPanel({ open: survivor.requested_id });
      await drawer();
      const undo = nth(screen.getAllByRole("button", { name: "Undo merge" }), 0);

      fireEvent.click(undo);
      fireEvent.click(undo);
      await waitFor(() => expect(loads.mock.calls.length).toBeGreaterThan(1));
      fireEvent.click(undo);

      expect(api.called(`POST /systems/${alias.id}/unmerge`)).toHaveLength(1);
      expect(undo).toBeDisabled();
    },
  );

  it("keeps the merge and says why when undoing it fails", async () => {
    mergedApi(
      { ...hub, requested_id: alias.id, aliases: [aliasRef] },
      { "POST /systems/:id/unmerge": reply(409, { detail: "The merge is older than the last import" }) },
    );
    renderPanel({ open: alias.id });
    await drawer();

    await userEvent.click(nth(screen.getAllByRole("button", { name: "Undo merge" }), 0));

    expect(await screen.findByText("The merge is older than the last import")).toBeInTheDocument();
    expect(screen.getByText(/was merged into this system/)).toBeInTheDocument();
  });
});

describe("system drawer: closing", () => {
  it("closes with the close button", async () => {
    mockSystemsApi([hub]);
    renderPanel({ open: hub.id });

    await userEvent.click(within(await drawer()).getByRole("button", { name: "Close panel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes with Escape", async () => {
    mockSystemsApi([hub]);
    renderPanel({ open: hub.id });
    await drawer();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("leaves Escape to a dialog opened over it", async () => {
    mockSystemsApi([hub]);
    renderPanel({ open: hub.id });
    await userEvent.click(within(await drawer()).getByRole("button", { name: "Merge into…" }));
    expect(screen.getByRole("heading", { name: `Merge ${hub.label} into…` })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("heading", { name: `Merge ${hub.label} into…` })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: `System ${hub.label}` })).toBeInTheDocument();
  });
});
