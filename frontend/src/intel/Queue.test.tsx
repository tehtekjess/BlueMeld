import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { mockApi, nth, renderPage, reply, type ApiCall } from "../test/render";
import { Queue } from "./Queue";
import queueSample from "../test/fixtures/api/intel-queue.json";
import acceptedSample from "../test/fixtures/api/intel-ttp-reports-accepted.json";
import actors from "../test/fixtures/api/threat-actors.json";
import workspaces from "../test/fixtures/api/workspaces.json";
import type { IntelTTPRow, Me } from "@shared/types";
import { analyst, lead, lookups, never } from "./intelTestKit";
import { ik } from "./keys";

const queue = queueSample as unknown as IntelTTPRow[];
const accepted = acceptedSample as unknown as IntelTTPRow[];
const withManagement = nth(queue, 0);
const inReview = nth(queue, 1);
const submitted = nth(queue, 2);
const restricted = nth(queue, 3); // with Management, marked TLP:RED
const otherWorkspace = nth(workspaces, 1);
const invoiceSpider = actors.find((a) => a.name === "INVOICE SPIDER")!;

function openQueue(url = "/queue", routes: Record<string, unknown> = {}, me: Me = lead) {
  const api = mockApi({ ...lookups, "GET /intel/queue": queue, "GET /intel/ttp-reports": accepted, ...routes });
  renderPage(<Queue />, { me, path: "/queue", url });
  return api;
}

const reportLink = (t: IntelTTPRow) => screen.queryByRole("link", { name: new RegExp(`${t.key}\\s+${t.title}`) });
const seg = (name: string | RegExp) => screen.getByRole("tab", { name });
const lastQuery = (calls: ApiCall[]) => nth(calls, -1).query;

describe("Intel review queue", () => {
  it("shows a spinner while the queue loads", () => {
    openQueue("/queue", { "GET /intel/queue": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error with Try again, which reloads the queue", async () => {
    const api = openQueue("/queue", { "GET /intel/queue": reply(500, { detail: "Server error" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the review queue");
    expect(error).toHaveTextContent("Server error");
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called("GET /intel/queue")).toHaveLength(2);
  });

  it("says there is nothing here when the queue is empty", async () => {
    openQueue("/queue", { "GET /intel/queue": [] });

    expect(await screen.findByText("Nothing here")).toBeInTheDocument();
    expect(seg("Waiting (0)")).toBeInTheDocument();
    expect(seg("All (0)")).toBeInTheDocument();
  });

  it("lists the reports waiting for the Intel cell by default, with every filter's count", async () => {
    openQueue();

    await screen.findByText(submitted.title);
    expect(seg("Waiting (2)")).toHaveAttribute("aria-selected", "true");
    expect(seg("Held (0)")).toBeInTheDocument();
    expect(seg("External (0)")).toBeInTheDocument();
    expect(seg(`${lead.org.labels.management} (2)`)).toBeInTheDocument();
    expect(seg("All (4)")).toBeInTheDocument();
    expect(reportLink(inReview)).toBeInTheDocument();
    expect(reportLink(submitted)).toBeInTheDocument();
    expect(reportLink(withManagement)).not.toBeInTheDocument();
    expect(reportLink(restricted)).not.toBeInTheDocument();
  });

  it("leaves a held report out of Waiting and lists it, flagged, under Held", async () => {
    openQueue("/queue", { "GET /intel/queue": [{ ...inReview, held: true }, submitted] });

    await screen.findByText(submitted.title);
    expect(reportLink(inReview)).not.toBeInTheDocument();
    fireEvent.click(seg("Held (1)"));

    expect(reportLink(inReview)).toBeInTheDocument();
    expect(reportLink(submitted)).not.toBeInTheDocument();
    expect(screen.getByText("held")).toHaveClass("badge-warn");
  });

  it("opens the filter named in the URL, showing each report's marking and latest version", async () => {
    openQueue("/queue?filter=management");

    expect(await screen.findByText(restricted.title)).toBeInTheDocument();
    expect(seg(`${lead.org.labels.management} (2)`)).toHaveAttribute("aria-selected", "true");
    expect(reportLink(withManagement)).toBeInTheDocument();
    expect(reportLink(inReview)).not.toBeInTheDocument();
    expect(screen.getByText("TLP:RED")).toBeInTheDocument();
    expect(screen.getAllByText("latest v1")).toHaveLength(2);
  });

  it("names the external stage of a report that is at one", async () => {
    const external = {
      ...inReview,
      status: "external_review",
      stage: { ...inReview.stage!, key: "judging", kind: "external", label: "Judging panel" },
    };
    openQueue("/queue?filter=external", { "GET /intel/queue": [external, submitted] });

    expect(await screen.findByText("Judging panel")).toBeInTheDocument();
    expect(seg("External (1)")).toHaveAttribute("aria-selected", "true");
    expect(reportLink(submitted)).not.toBeInTheDocument();
  });

  it("narrows the queue to one workspace", async () => {
    openQueue("/queue?filter=all");
    await screen.findByText(submitted.title);

    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), { target: { value: otherWorkspace.id } });

    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "All blue teams" })).toBeInTheDocument();
  });

  it("searches the queue by technique", async () => {
    openQueue("/queue?filter=all");
    await screen.findByText(submitted.title);

    fireEvent.change(screen.getByRole("textbox", { name: "Key, title, technique, actor" }), {
      target: { value: restricted.technique!.name.toLowerCase() },
    });

    expect(reportLink(restricted)).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2); // the header and the one match
  });

  it("groups by workspace, using the organization's label for the switch", async () => {
    openQueue("/queue?filter=all");
    await screen.findByText(submitted.title);

    expect(seg(lead.org.labels.workspace)).toHaveAttribute("aria-selected", "true");
    const group = screen.getByRole("heading", { level: 3 });
    expect(group).toHaveTextContent(`${withManagement.workspace_name} 4`);
    expect(screen.queryByRole("columnheader", { name: "Workspace" })).not.toBeInTheDocument();
  });

  it("groups by actor, each actor's reports split by workspace", async () => {
    openQueue("/queue?filter=all");
    await screen.findByText(submitted.title);

    fireEvent.click(seg("Actor"));

    const groups = screen.getAllByRole("heading", { level: 3 });
    expect(groups.map((g) => g.textContent)).toEqual([
      `${invoiceSpider.name} 2`,
      `${submitted.threat_actor!.name}proposed 1`,
      `${restricted.threat_actor!.name} 1`,
    ]);
    const spider = groups[0]!.closest("section")!;
    expect(within(spider).getByText(withManagement.workspace_name)).toBeInTheDocument();
    expect(within(spider).getByRole("link", { name: new RegExp(withManagement.title) })).toBeInTheDocument();
    expect(within(spider).getByRole("link", { name: new RegExp(inReview.title) })).toBeInTheDocument();
  });

  it("links each report to its review and to the board it came from", async () => {
    openQueue();
    await screen.findByText(submitted.title);

    expect(reportLink(submitted)).toHaveAttribute("href", `/t/${submitted.id}`);
    const board = screen.getByRole("link", {
      name: `#${submitted.investigation!.number} ${submitted.investigation!.title}`,
    });
    expect(board).toHaveAttribute("href", `/b/${submitted.investigation!.id}`);
  });

  it("flags gaps the team waived and shows a dash for a report without a submit time", async () => {
    openQueue("/queue", {
      "GET /intel/queue": [{ ...submitted, waived_gaps: 2, submitted_at: null, investigation: null }],
    });

    expect(await screen.findByText("2 waived")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText(/^from/)).not.toBeInTheDocument();
  });

  it.each([
    ["the lead", lead, "Submitted TTP reports across blue teams, oldest first. Open one to review it."],
    ["an analyst", analyst, "Submitted TTP reports across workspaces, oldest first. Open one to review it."],
  ])("names the workspaces with the organization's label for %s", async (_who, me, sub) => {
    openQueue("/queue", {}, me);

    expect(await screen.findByText(sub)).toBeInTheDocument();
  });
});

describe("All TTP reports", () => {
  it("switches to every TTP report and back to the queue", async () => {
    const api = openQueue();
    await screen.findByText(submitted.title);

    fireEvent.click(screen.getByRole("tab", { name: "All TTP reports" }));

    expect(await screen.findByText(nth(accepted, 0).title)).toBeInTheDocument();
    expect(screen.getByText("Every TTP report in the organization, newest activity first.")).toBeInTheDocument();
    expect(api.called("GET /intel/ttp-reports")).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "Review queue" }));
    expect(await screen.findByText(submitted.title)).toBeInTheDocument();
  });

  it("opens with the status named in the URL", async () => {
    const api = openQueue("/queue?view=all&status=accepted");

    expect(await screen.findByText(nth(accepted, 0).title)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveValue("accepted");
    expect(lastQuery(api.called("GET /intel/ttp-reports")).get("status")).toBe("accepted");
  });

  it("names the stages in the status filter with the organization's labels", async () => {
    openQueue("/queue?view=all");
    const status = screen.getByRole("combobox", { name: "Status" });

    expect(within(status).getByRole("option", { name: `With the ${lead.org.labels.intel_cell}` })).toBeInTheDocument();
    expect(within(status).getByRole("option", { name: `With ${lead.org.labels.management}` })).toBeInTheDocument();
    await screen.findByText(nth(accepted, 0).title);
  });

  it("sends each filter to the API, trimmed, and leaves out the empty ones", async () => {
    const api = openQueue("/queue?view=all");
    await screen.findByText(nth(accepted, 0).title);
    expect([...lastQuery(api.called("GET /intel/ttp-reports")).keys()]).toEqual([]);

    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "submitted,intel_review" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Workspace" }), { target: { value: otherWorkspace.id } });
    fireEvent.change(screen.getByRole("combobox", { name: "Threat actor" }), { target: { value: invoiceSpider.id } });
    fireEvent.change(screen.getByRole("textbox", { name: "ATT&CK technique" }), { target: { value: " T1048 " } });
    fireEvent.change(screen.getByRole("textbox", { name: "Search titles" }), { target: { value: " exfil " } });

    await expect.poll(() => lastQuery(api.called("GET /intel/ttp-reports")).get("q")).toBe("exfil");
    expect(Object.fromEntries(lastQuery(api.called("GET /intel/ttp-reports")))).toEqual({
      status: "submitted,intel_review",
      workspace_id: otherWorkspace.id,
      actor_id: invoiceSpider.id,
      attack_id: "T1048",
      q: "exfil",
    });
  });

  it("keeps the last list on screen while the next one loads", async () => {
    openQueue("/queue?view=all", {
      "GET /intel/ttp-reports": (call: ApiCall) => (call.query.get("q") ? never() : accepted),
    });
    await screen.findByText(nth(accepted, 0).title);

    fireEvent.change(screen.getByRole("textbox", { name: "Search titles" }), { target: { value: "smb" } });

    expect(screen.getByText(nth(accepted, 0).title)).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("shows a spinner while the list loads", () => {
    openQueue("/queue?view=all", { "GET /intel/ttp-reports": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a load error with Try again, which reloads the list", async () => {
    const api = openQueue("/queue?view=all", { "GET /intel/ttp-reports": reply(503, { detail: "Database busy" }) });

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load the TTP reports");
    expect(error).toHaveTextContent("Database busy");
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    await expect.poll(() => api.called("GET /intel/ttp-reports")).toHaveLength(2);
  });

  it("says no TTP reports match when the list is empty", async () => {
    openQueue("/queue?view=all", { "GET /intel/ttp-reports": [] });

    expect(await screen.findByText("No TTP reports match")).toBeInTheDocument();
  });
});

describe("TTP reports: refreshes", () => {
  it("regression: a failed refresh of the review queue keeps the reports on screen", async () => {
    let fail = false;
    mockApi({ ...lookups, "GET /intel/queue": () => (fail ? reply(502, { detail: "Bad gateway" }) : queue) });
    const { client } = renderPage(<Queue />, { me: lead, path: "/queue", url: "/queue" });
    expect(await screen.findByRole("link", { name: new RegExp(inReview.title) })).toBeInTheDocument();
    fail = true;

    await client.invalidateQueries({ queryKey: ik.queue });

    expect(screen.queryByText("Could not load the review queue")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: new RegExp(inReview.title) })).toBeInTheDocument();
  });
});
