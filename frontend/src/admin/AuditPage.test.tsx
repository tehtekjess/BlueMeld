import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as formatModule from "@shared/format";
import { fmtTime } from "@shared/format";
import { failOnce, mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import { AuditPage } from "./AuditPage";
import audit from "../test/fixtures/api/admin-audit.json";
import users from "../test/fixtures/api/admin-users.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";
import type { AuditRow } from "./data";
import { control, findToast } from "./adminTestKit";

// Each table row formats its time once per render, so the count of calls tells when the table re-renders.
vi.mock("@shared/format", async (importOriginal) => {
  const real = await importOriginal<typeof formatModule>();
  return { ...real, fmtTime: vi.fn(real.fmtTime) };
});

const me = meAdmin as unknown as Me;
const rows = audit as AuditRow[];
const newest = nth(rows, 0);
const withDetail = rows.find((r) => Object.keys(r.detail).length > 0)!;
const withoutDetail = rows.find((r) => Object.keys(r.detail).length === 0)!;
const actor = users.find((u) => u.id === withDetail.actor_id)!;
/** A full page: the server may hold older entries. */
const fullPage: AuditRow[] = Array.from({ length: 100 }, (_, i) => ({ ...nth(rows, i % rows.length), id: 1000 - i }));
const older: AuditRow[] = [{ ...newest, id: 1, action: "org.created", detail: {} }];

/** The audit page over `answer` (the rows, an error, or a handler), with the recorded users. */
function renderAudit(answer: unknown = rows) {
  const api = mockApi({ "GET /admin/audit": answer, "GET /admin/users": users });
  renderPage(<AuditPage />, { me, path: "/audit" });
  return api;
}

/** The query of the last audit request. */
function lastQuery(api: ReturnType<typeof mockApi>): URLSearchParams {
  return nth(api.called("GET /admin/audit"), -1).query;
}

/** The table row of an entry, found by its target (the first, when several entries share it). */
async function rowOf(r: AuditRow): Promise<HTMLElement> {
  return nth(await screen.findAllByText(r.target_id!), 0).closest("tr")!;
}

describe("Admin Audit log", () => {
  it("shows a load error instead of 'No entries match' when the log fails to load", async () => {
    mockApi({ "GET /admin/audit": reply(500, { detail: "Database unavailable" }), "GET /admin/users": users });
    renderPage(<AuditPage />, { me, path: "/audit" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the audit log");
    expect(screen.queryByText("No entries match")).not.toBeInTheDocument();
  });

  it("loads the log again from the load error's Try again", async () => {
    let calls = 0;
    renderAudit(() => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : rows));
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await rowOf(newest)).toBeInTheDocument();
  });

  it("shows a spinner while the log loads", async () => {
    renderAudit();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await rowOf(newest)).toBeInTheDocument();
  });

  it("loads the newest page without filters", async () => {
    const api = renderAudit();
    const row = await rowOf(newest);
    expect(within(row).getByText(newest.actor_name)).toBeInTheDocument();
    expect(Object.fromEntries(lastQuery(api))).toEqual({ limit: "100" });
    expect(screen.queryByRole("button", { name: "Load older" })).not.toBeInTheDocument();
  });

  it("says no entries match when the log is empty", async () => {
    renderAudit([]);
    expect(await screen.findByText("No entries match")).toBeInTheDocument();
  });

  it("sends the filters, trimmed", async () => {
    const api = renderAudit([newest, withDetail]);
    await rowOf(newest);
    await userEvent.type(control("Action starts with"), " version. ", { delay: null });
    await userEvent.selectOptions(control("Actor"), actor.id);
    await userEvent.type(control("Target id"), ` ${withDetail.target_id} `, { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await waitFor(() => expect(api.called("GET /admin/audit")).toHaveLength(2));
    expect(Object.fromEntries(lastQuery(api))).toEqual({
      action: "version.",
      actor_id: actor.id,
      target_id: withDetail.target_id,
      limit: "100",
    });
  });

  it("offers every user as an actor", async () => {
    renderAudit();
    const select = await waitFor(() => {
      const el = control("Actor") as HTMLSelectElement;
      expect(el.options).toHaveLength(users.length + 1);
      return el;
    });
    expect(nth([...select.options], 0).text).toBe("Anyone");
  });

  it("shows the users' load error in place of the Actor list when they fail to load", async () => {
    mockApi({ "GET /admin/audit": rows, "GET /admin/users": reply(500, { detail: "Directory unavailable" }) });
    renderPage(<AuditPage />, { me, path: "/audit" });

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the users");
    expect(error).toHaveTextContent("Directory unavailable");
    expect(screen.queryByRole("option", { name: "Anyone" })).not.toBeInTheDocument();
  });

  it("loads the users again from their load error's Try again", async () => {
    const api = mockApi({ "GET /admin/audit": rows, "GET /admin/users": failOnce(users) });
    renderPage(<AuditPage />, { me, path: "/audit" });
    const error = await screen.findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: actor.display_name })).toBeInTheDocument();
    expect(api.called("GET /admin/users")).toHaveLength(2);
  });

  it("empties the filters on Clear", async () => {
    renderAudit([newest, withDetail]);
    await rowOf(newest);
    await userEvent.type(control("Action starts with"), "version.", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(control("Action starts with")).toHaveValue("");
  });

  it("reloads without the filters on Clear (regression KD-36)", async () => {
    const api = renderAudit([newest, withDetail]);
    await rowOf(newest);
    await userEvent.type(control("Action starts with"), "version.", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() => expect(api.called("GET /admin/audit")).toHaveLength(3));
    expect(Object.fromEntries(lastQuery(api))).toEqual({ limit: "100" });
  });

  it("loads older entries with the filters the list shows, not ones typed since (regression KD-36)", async () => {
    const api = renderAudit((call: ApiCall) => (call.query.get("before") ? older : fullPage));
    await userEvent.type(control("Action starts with"), "version.", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await waitFor(() => expect(api.called("GET /admin/audit")).toHaveLength(2));
    await userEvent.clear(control("Action starts with"));
    await userEvent.type(control("Action starts with"), "evidence.", { delay: null });

    await userEvent.click(await screen.findByRole("button", { name: "Load older" }));

    await waitFor(() => expect(api.called("GET /admin/audit")).toHaveLength(3));
    expect(lastQuery(api).get("action")).toBe("version.");
  });

  it("tries the filters the list was loaded with again from the load error's Try again (regression KD-36)", async () => {
    let calls = 0;
    const api = renderAudit(() => (++calls === 2 ? reply(500, { detail: "Database unavailable" }) : rows));
    await rowOf(newest);
    await userEvent.type(control("Action starts with"), "version.", { delay: null });
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await screen.findByTestId("load-error");
    await userEvent.clear(control("Action starts with"));

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(api.called("GET /admin/audit")).toHaveLength(3));
    expect(lastQuery(api).get("action")).toBe("version.");
  });

  it("shows an entry's detail in full when it is opened, and hides it again", async () => {
    renderAudit();
    const row = await rowOf(withDetail);
    const pretty = JSON.stringify(withDetail.detail, null, 2);
    await userEvent.click(row);
    expect(screen.getByText((_, el) => el?.tagName === "PRE" && el.textContent === pretty)).toBeInTheDocument();
    await userEvent.click(row);
    expect(screen.queryByText((_, el) => el?.tagName === "PRE")).not.toBeInTheDocument();
  });

  it("does not open an entry that has no detail", async () => {
    renderAudit([withoutDetail]);
    await userEvent.click(await rowOf(withoutDetail));
    expect(screen.queryByText((_, el) => el?.tagName === "PRE")).not.toBeInTheDocument();
  });

  it("marks an entry made by a service account", async () => {
    renderAudit([{ ...withDetail, actor_kind: "api_client", actor_name: "Scoring app" }]);
    const row = await rowOf(withDetail);
    expect(within(row).getByText("api_client")).toBeInTheDocument();
    expect(within(row).getByText("Scoring app")).toBeInTheDocument();
  });

  it("loads older entries after a full page, and stops when they run out", async () => {
    const api = renderAudit((call: ApiCall) => (call.query.get("before") ? older : fullPage));
    await userEvent.click(await screen.findByRole("button", { name: "Load older" }));
    expect(await screen.findByText("org.created")).toBeInTheDocument();
    expect(lastQuery(api).get("before")).toBe(String(nth(fullPage, -1).id));
    expect(screen.getAllByRole("row")).toHaveLength(1 + fullPage.length + older.length);
    expect(screen.queryByRole("button", { name: "Load older" })).not.toBeInTheDocument();
  });

  it("lets a keyboard user reach and scroll the table, named (regression: the scrolling wrapper took no focus)", async () => {
    renderAudit();
    await rowOf(newest);

    const region = screen.getByRole("region", { name: "Audit log entries" });

    expect(region).toHaveAttribute("tabindex", "0");
    expect(within(region).getByRole("table")).toBeInTheDocument();
  });

  it("does not draw the table again on every keystroke in the filters (regression: typing was slow over 100 rows)", async () => {
    renderAudit(fullPage);
    await screen.findAllByText(nth(fullPage, -1).target_id!);
    const before = vi.mocked(fmtTime).mock.calls.length;

    await userEvent.type(control("Action starts with"), "version.", { delay: null });
    await userEvent.type(control("Target id"), "inv_", { delay: null });

    expect(control("Target id")).toHaveValue("inv_");
    expect(vi.mocked(fmtTime).mock.calls.length).toBe(before);
  });

  it("keeps the entries and says why when older ones fail to load", async () => {
    renderAudit((call: ApiCall) =>
      call.query.get("before") ? reply(500, { detail: "The audit store is busy" }) : fullPage,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Load older" }));
    expect(await findToast("The audit store is busy")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load older" })).toBeInTheDocument();
  });
});
