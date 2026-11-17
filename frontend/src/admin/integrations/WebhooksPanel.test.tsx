import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, renderPage, reply } from "../../test/render";
import { WebhooksPanel } from "./WebhooksPanel";
import orgFixture from "../../test/fixtures/api/admin-organization.json";
import type { AdminOrg, WebhookRow } from "../data";
import { bodyOf, control, dialog, findToast, me, withLabels } from "../adminTestKit";
import type { Me } from "@shared/types";

const org = orgFixture as unknown as AdminOrg;
const hook: WebhookRow = {
  id: "whk_chat",
  name: "Ops chat",
  url: "https://hooks.slack.example/T/B/X",
  kind: "slack",
  event_types: [],
  urgent_only: false,
  active: true,
  recent: [],
};
const pager: WebhookRow = {
  ...hook,
  id: "whk_pager",
  name: "Duty pager",
  kind: "generic",
  url: "https://pager.example/bluemeld",
  event_types: ["action_request.raised", "action_request.endorsed", "version.accepted"],
  urgent_only: true,
  active: false,
  recent: [
    { id: 7, status: "failed", attempts: 3, response_status: 500, error: "Internal Server Error" },
    { id: 8, status: "delivered", attempts: 1, response_status: 200, error: null },
    { id: 9, status: "pending", attempts: 0, response_status: null, error: null },
  ],
};

/** The webhooks panel over `hooks`, accepting every change. */
function renderHooks(hooks: WebhookRow[] = [hook], extra: Record<string, unknown> = {}, who: Me = me) {
  const api = mockApi({
    "GET /admin/webhooks": hooks,
    "GET /admin/organization": org,
    "POST /admin/webhooks": { id: "whk_new", secret: "whsec-shown-once" },
    "PATCH /admin/webhooks/:id": {},
    "DELETE /admin/webhooks/:id": {},
    "POST /admin/webhooks/:id/test": {},
    ...extra,
  });
  renderPage(<WebhooksPanel />, { me: who, path: "/integrations" });
  return api;
}

/** Open the New webhook dialog and fill in its name and URL. */
async function startNew(name: string, url: string) {
  await userEvent.click(await screen.findByRole("button", { name: "New webhook" }));
  if (name) await userEvent.type(control("Name", dialog()), name, { delay: null });
  if (url) await userEvent.type(control("URL", dialog()), url, { delay: null });
}

/** The table row of a webhook. */
async function row(name: string) {
  return (await screen.findByText(name)).closest("tr")!;
}

/** The checkboxes under one event group's heading in the open dialog. */
function group(heading: string) {
  return within(within(dialog()).getByText(heading).parentElement!);
}

/** How many times the list was loaded. */
function loads(api: ReturnType<typeof mockApi>) {
  return api.called("GET /admin/webhooks").length;
}

describe("Admin webhooks list", () => {
  it("says there are no webhooks yet", async () => {
    renderHooks([]);
    expect(await screen.findByText("No webhooks")).toBeInTheDocument();
  });

  it("shows a spinner while the webhooks load", async () => {
    renderHooks();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByText(hook.name)).toBeInTheDocument();
  });

  it("loads the webhooks again from the load error's Try again", async () => {
    let calls = 0;
    renderHooks([], {
      "GET /admin/webhooks": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : [hook]),
    });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the webhooks");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(hook.name)).toBeInTheDocument();
  });

  it("shows each webhook's kind, events, recent deliveries and status", async () => {
    renderHooks([hook, pager]);
    const chat = await row(hook.name);
    expect(within(chat).getByText("All events")).toBeInTheDocument();
    expect(within(chat).getByText("none yet")).toBeInTheDocument();
    expect(within(chat).getByText("Active")).toBeInTheDocument();
    const duty = await row(pager.name);
    expect(within(duty).getByText("urgent only")).toBeInTheDocument();
    expect(within(duty).getByText("3 selected")).toBeInTheDocument();
    expect(within(duty).getByText("Paused")).toBeInTheDocument();
    expect(within(duty).getByTitle(/^#7 failed/)).toHaveAttribute(
      "title",
      "#7 failed (500): Internal Server Error\n#8 delivered (200)\n#9 pending",
    );
  });

  it("reloads the list from Refresh", async () => {
    const api = renderHooks();
    await screen.findByText(hook.name);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(loads(api)).toBe(2));
  });

  it("queues a test event for this webhook only and says when it will show", async () => {
    const api = renderHooks();
    await userEvent.click(within(await row(hook.name)).getByRole("button", { name: "Send a test event" }));
    expect(
      await findToast(/^Test event queued for this webhook only; delivery status appears here/),
    ).toBeInTheDocument();
    expect(api.called(`POST /admin/webhooks/${hook.id}/test`)).toHaveLength(1);
  });

  it("offers no test event for a paused webhook, and says to resume it", async () => {
    const api = renderHooks([pager]);
    const send = within(await row(pager.name)).getByRole("button", { name: "Send a test event" });
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute("title", "Resume the webhook to send a test event");
    fireEvent.click(send);
    expect(api.called(`POST /admin/webhooks/${pager.id}/test`)).toHaveLength(0);
  });

  it("queues one test event when Send a test event is clicked twice (regression: no busy guard)", async () => {
    const api = renderHooks([hook], { "POST /admin/webhooks/:id/test": () => new Promise(() => undefined) });
    const send = within(await row(hook.name)).getByRole("button", { name: "Send a test event" });

    fireEvent.click(send);
    fireEvent.click(send);

    expect(api.called(`POST /admin/webhooks/${hook.id}/test`)).toHaveLength(1);
  });

  it("pauses once when Pause is clicked twice (regression: no busy guard)", async () => {
    const api = renderHooks([hook], { "PATCH /admin/webhooks/:id": () => new Promise(() => undefined) });
    const pause = within(await row(hook.name)).getByRole("button", { name: "Pause" });

    fireEvent.click(pause);
    fireEvent.click(pause);

    expect(api.called(`PATCH /admin/webhooks/${hook.id}`)).toHaveLength(1);
  });

  it("says why a test event could not be queued", async () => {
    renderHooks([hook], { "POST /admin/webhooks/:id/test": reply(409, { detail: "The webhook is paused" }) });
    await userEvent.click(within(await row(hook.name)).getByRole("button", { name: "Send a test event" }));
    expect(await findToast("The webhook is paused")).toBeInTheDocument();
  });

  it.each([
    { h: hook, button: "Pause", active: false },
    { h: pager, button: "Resume", active: true },
  ])("$button sends active: $active and reloads the list", async ({ h, button, active }) => {
    const api = renderHooks([h]);
    await userEvent.click(within(await row(h.name)).getByRole("button", { name: button }));
    await waitFor(() => expect(loads(api)).toBe(2));
    expect(bodyOf(api.called(`PATCH /admin/webhooks/${h.id}`)[0])).toEqual({ active });
  });

  it("says why a webhook could not be paused", async () => {
    renderHooks([hook], { "PATCH /admin/webhooks/:id": reply(403, { detail: "Admins only" }) });
    await userEvent.click(within(await row(hook.name)).getByRole("button", { name: "Pause" }));
    expect(await findToast("Admins only")).toBeInTheDocument();
  });

  it("deletes a webhook after confirming, and reloads the list", async () => {
    const api = renderHooks();
    await userEvent.click(within(await row(hook.name)).getByRole("button", { name: "Delete" }));
    expect(within(dialog()).getByText("Pending deliveries to this endpoint are dropped.")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called(`DELETE /admin/webhooks/${hook.id}`)).toHaveLength(1);
    await waitFor(() => expect(loads(api)).toBe(2));
  });
});

describe("Admin webhook dialog", () => {
  it("creates a webhook for all events and shows its signing secret once", async () => {
    const api = renderHooks();
    await startNew("  SOC bridge ", " https://soc.example/hook ");
    expect(within(dialog()).getByText("JSON envelope with the event payload")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    await waitFor(() => expect(api.called("POST /admin/webhooks")).toHaveLength(1));
    expect(bodyOf(api.called("POST /admin/webhooks")[0])).toEqual({
      name: "SOC bridge",
      url: "https://soc.example/hook",
      kind: "generic",
      event_types: [],
      urgent_only: false,
    });
    expect(await screen.findByRole("heading", { name: "Signing secret for SOC bridge" })).toBeInTheDocument();
    expect(within(dialog()).getByText("whsec-shown-once")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "I have stored it" }));
    expect(screen.queryByText("whsec-shown-once")).not.toBeInTheDocument();
  });

  it("sends only the events picked, to a chat channel, urgent only", async () => {
    const api = renderHooks();
    await startNew("Paging", "https://chat.example/hook");
    await userEvent.selectOptions(control("Kind", dialog()), "teams");
    expect(within(dialog()).getByText("Short chat message with a link")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    await userEvent.click(group("Action requests").getByRole("checkbox", { name: "raised" }));
    await userEvent.click(group(me.org.labels.bulletins).getByRole("checkbox", { name: "published" }));
    await userEvent.click(within(dialog()).getByRole("checkbox", { name: /Urgent only/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    await waitFor(() => expect(api.called("POST /admin/webhooks")).toHaveLength(1));
    expect(bodyOf(api.called("POST /admin/webhooks")[0])).toMatchObject({
      kind: "teams",
      event_types: ["action_request.raised", "bulletin.published"],
      urgent_only: true,
    });
  });

  it("groups the events under the organization's names", async () => {
    renderHooks([hook], {}, withLabels({ management: "Exercise control", bulletins: "Notices" }));
    await startNew("", "");
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    expect(within(dialog()).getByText("Versions (reports forwarded to Exercise control)")).toBeInTheDocument();
    expect(within(dialog()).getByText("Notices")).toBeInTheDocument();
    expect(group("TTP reports").getByRole("checkbox", { name: "stage changed" })).not.toBeChecked();
  });

  it("lists boards closed, reopened and merged, and requests returned, declined and denied, in their groups", async () => {
    const added = [
      "investigation.closed",
      "investigation.reopened",
      "investigation.merged",
      "action_request.returned",
      "action_request.declined",
      "action_request.denied",
    ];
    const events = [...new Set([...org.options.webhook_events, ...added])];
    renderHooks([hook], { "GET /admin/organization": { ...org, options: { ...org.options, webhook_events: events } } });
    await startNew("", "");
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    const boards = group(me.org.labels.investigations);
    expect(boards.getAllByRole("checkbox").map((c) => c.parentElement?.textContent)).toEqual(
      expect.arrayContaining(["closed", "reopened", "merged"]),
    );
    const requests = group("Action requests");
    expect(requests.getAllByRole("checkbox").map((c) => c.parentElement?.textContent)).toEqual(
      expect.arrayContaining(["returned", "declined", "denied"]),
    );
  });

  it("falls back to the default names, and names a group it does not know by its key", async () => {
    const events = [...org.options.webhook_events, "red_team.drill_started"];
    renderHooks(
      [hook],
      { "GET /admin/organization": { ...org, options: { ...org.options, webhook_events: events } } },
      withLabels({ management: "", bulletins: "" }),
    );
    await startNew("", "");
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    expect(within(dialog()).getByText("Versions (reports forwarded to Management)")).toBeInTheDocument();
    expect(within(dialog()).getByText("Bulletins")).toBeInTheDocument();
    expect(group("red team").getByRole("checkbox", { name: "drill started" })).toBeInTheDocument();
  });

  it("shows the event types' load error instead of an empty list to pick from", async () => {
    renderHooks([hook], { "GET /admin/organization": reply(500, { detail: "Database unavailable" }) });
    await startNew("", "");

    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));

    const error = await within(dialog()).findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the event types");
    expect(error).toHaveTextContent("Database unavailable");
    expect(within(dialog()).queryByText("Action requests")).not.toBeInTheDocument();
  });

  it("loads the event types again from the load error's Try again", async () => {
    const api = renderHooks([hook], { "GET /admin/organization": failOnce(org) });
    await startNew("", "");
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    const error = await within(dialog()).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(dialog()).findByText("Action requests")).toBeInTheDocument();
    expect(api.called("GET /admin/organization")).toHaveLength(2);
  });

  it("refuses to send only these events when none is picked", async () => {
    const api = renderHooks();
    await startNew("Paging", "https://chat.example/hook");
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    expect(await findToast("Pick at least one event, or send all")).toBeInTheDocument();
    expect(api.called("POST /admin/webhooks")).toHaveLength(0);
  });

  it.each([
    ["no name", "", "https://chat.example/hook"],
    ["a URL that is not http(s)", "Paging", "ftp://chat.example/hook"],
  ])("refuses a webhook with %s", async (_case, name, url) => {
    const api = renderHooks();
    await startNew(name, url);
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    expect(await findToast("A name and an http(s) URL are required")).toBeInTheDocument();
    expect(api.called("POST /admin/webhooks")).toHaveLength(0);
  });

  it("keeps the dialog open with the server's reason when creating fails", async () => {
    renderHooks([hook], {
      "POST /admin/webhooks": reply(422, { detail: "The URL must be reachable from the server" }),
    });
    await startNew("Paging", "http://localhost:9/hook");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create and show secret" }));
    expect(await findToast("The URL must be reachable from the server")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New webhook" })).toBeInTheDocument();
  });

  it("edits a webhook, starting from its events, and saves it", async () => {
    const api = renderHooks([pager]);
    await userEvent.click(within(await row(pager.name)).getByRole("button", { name: "Edit" }));
    expect(within(dialog()).getByRole("radio", { name: /Only these/ })).toBeChecked();
    await userEvent.click(group("Action requests").getByRole("checkbox", { name: "endorsed" }));
    await userEvent.click(within(dialog()).getByRole("radio", { name: /All events/ }));
    await userEvent.click(within(dialog()).getByRole("radio", { name: /Only these/ }));
    expect(group("Action requests").getByRole("checkbox", { name: "raised" })).toBeChecked();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /admin/webhooks/${pager.id}`)).toHaveLength(1));
    expect(bodyOf(api.called(`PATCH /admin/webhooks/${pager.id}`)[0])).toEqual({
      name: pager.name,
      url: pager.url,
      kind: pager.kind,
      event_types: ["action_request.raised", "version.accepted"],
      urgent_only: true,
    });
    expect(await findToast("Webhook updated")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Cancel without saving", async () => {
    const api = renderHooks();
    await userEvent.click(within(await row(hook.name)).getByRole("button", { name: "Edit" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(`PATCH /admin/webhooks/${hook.id}`)).toHaveLength(0);
  });
});
