import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, latestToast, mockApi, nth, renderPage, reply } from "../../test/render";
import { INTEL_STORAGE } from "../keys";
import { copRoutes, lead, proposal, renderCop, systems, updatedSystemLabel, upload } from "./copTestKit";
import { DiagramReview } from "./DiagramReview";
import type { Proposal, UploadRow } from "./proposal";

const pending = () => new Promise<never>(() => undefined);
const ready = upload("proposal_ready");
const id = ready.id;
const [esx, app, dc] = [nth(proposal.hosts, 0), nth(proposal.hosts, 1), nth(proposal.hosts, 2)];
const subnet = nth(proposal.subnets, 0);
const dialog = () => screen.getByRole("dialog");
const stored = (): unknown => JSON.parse(localStorage.getItem(INTEL_STORAGE.pendingUploads) || "null");

/** Render the review on its own for an upload the API answers with `answer`. */
function renderReview(answer: unknown) {
  const api = mockApi({ "GET /environment/uploads/:id": answer, "GET /cop/systems": systems });
  renderPage(<DiagramReview id={id} onClose={vi.fn()} onFinished={vi.fn()} />, { me: lead });
  return api;
}

/** Open the review from the COP page's list of pending uploads. */
async function openReview(routes: Record<string, unknown> = {}) {
  localStorage.setItem(INTEL_STORAGE.pendingUploads, JSON.stringify([id]));
  const api = mockApi(copRoutes({ "GET /environment/uploads/:id": ready, ...routes }));
  renderCop();
  fireEvent.click(await screen.findByRole("button", { name: "Review" }));
  await screen.findByRole("heading", { name: `Diagram: ${ready.filename}` });
  return api;
}

/** The table row of the proposal's host `i`. */
const hostRow = (i: number) => nth(screen.getAllByRole("textbox", { name: "Hostname" }), i).closest("tr")!;
const linkTexts = () =>
  screen.queryAllByRole("button", { name: /^Remove link / }).map((b) => b.closest("li")!.textContent);
const accept = () => screen.getByRole("button", { name: /^Accept \d+ system/ });

/** Accept, and the proposal sent with it. */
async function acceptedProposal(api: Awaited<ReturnType<typeof openReview>>): Promise<Proposal> {
  fireEvent.click(accept());
  await waitFor(() => expect(api.called(`POST /environment/uploads/${id}/proposal/accept`)).toHaveLength(1));
  return (api.called(`POST /environment/uploads/${id}/proposal/accept`)[0]!.body as { proposal: Proposal }).proposal;
}

describe("Diagram review: states", () => {
  it("shows Loading under a general title while the upload loads", () => {
    renderReview(pending);

    expect(screen.getByRole("heading", { name: "Diagram proposal" })).toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows why the upload could not be loaded", async () => {
    renderReview(reply(404, { detail: "Upload not found" }));

    const error = await within(dialog()).findByTestId("load-error");
    expect(within(error).getByText("Could not load the upload")).toBeInTheDocument();
    expect(within(error).getByText("Upload not found")).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("loads the upload again on Try again", async () => {
    const api = renderReview(failOnce(ready));
    const error = await within(dialog()).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: `Diagram: ${ready.filename}` })).toBeInTheDocument();
    expect(api.called(`GET /environment/uploads/${id}`)).toHaveLength(2);
  });

  it.each([["uploaded"], ["processing"]] as const)(
    "says the map agent is still reading an upload %s",
    async (status) => {
      renderReview(upload(status));

      expect(await screen.findByText(/The map agent is reading the diagram/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Accept/ })).not.toBeInTheDocument();
    },
  );

  it.each([
    ["the map agent's reason", upload("failed"), upload("failed").error!],
    ["a general message without one", upload("failed", { error: null }), "The diagram could not be read."],
  ])("says the diagram could not be read, with %s", async (_case, answer: UploadRow, message) => {
    renderReview(answer);

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it.each([["accepted"], ["discarded"]] as const)(
    "says an upload that was %s has nothing left to review",
    async (status) => {
      renderReview(upload(status));

      expect(await screen.findByText(`This upload was ${status}; there is nothing left to review.`)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
    },
  );
});

describe("Diagram review: the proposal", () => {
  it("shows the summary and the proposed systems, subnets and links", async () => {
    await openReview();

    expect(screen.getByText(`The map agent proposes ${proposal.summary}.`)).toBeInTheDocument();
    expect(screen.getByText(`Systems (${proposal.hosts.length})`)).toBeInTheDocument();
    expect(screen.getByText(`Subnets (${proposal.subnets.length})`)).toBeInTheDocument();
    expect(linkTexts()).toEqual(proposal.links.map((l) => `${l.from} → ${l.to}`));
    expect(screen.getByRole("textbox", { name: `Name of ${subnet.cidr}` })).toHaveValue(subnet.name);
    expect(screen.getByRole("textbox", { name: `Name of ${subnet.cidr}` }).closest("tr")).toHaveTextContent("2");
    expect(accept()).toHaveTextContent(`Accept ${proposal.hosts.length} systems`);
  });

  it("marks a system the COP already has: it keeps its kind and band", async () => {
    await openReview();

    const row = hostRow(2);
    expect(row).toHaveTextContent(`updates COP system ${updatedSystemLabel}`);
    expect(within(row).getByRole("combobox", { name: "Kind" })).toBeDisabled();
    expect(within(row).getByText("kept")).toBeInTheDocument();
    expect(within(hostRow(0)).getByText(esx.band!)).toBeInTheDocument();
    expect(within(hostRow(1)).getByText("blue")).toBeInTheDocument(); // no band read: a new system is blue
  });

  it("carries a renamed host through the links and what runs on it", async () => {
    const api = await openReview();

    fireEvent.change(within(hostRow(0)).getByRole("textbox", { name: "Hostname" }), { target: { value: "ESX-03" } });

    expect(within(hostRow(1)).getByRole("combobox", { name: "Runs on" })).toHaveValue("ESX-03");
    const sent = await acceptedProposal(api);
    expect(sent.links).toEqual([
      { from: "ESX-03", to: dc.hostname },
      { from: app.hostname, to: dc.hostname },
    ]);
    expect(nth(sent.hosts, 1).runs_on).toBe("ESX-03");
  });

  it("drops a removed host's links, and what ran on it runs on nothing", async () => {
    const api = await openReview();

    fireEvent.click(screen.getByRole("button", { name: `Remove ${esx.hostname}` }));

    expect(linkTexts()).toEqual([`${app.hostname} → ${dc.hostname}`]);
    expect(within(hostRow(0)).getByRole("combobox", { name: "Runs on" })).toHaveValue("");
    expect(accept()).toHaveTextContent("Accept 2 systems");
    const sent = await acceptedProposal(api);
    expect(sent.hosts.map((h) => h.hostname)).toEqual([app.hostname, dc.hostname]);
  });

  it("names a host without a hostname by its IP", async () => {
    await openReview({
      "GET /environment/uploads/:id": upload("proposal_ready", {
        proposal: { ...proposal, hosts: [{ ...esx, hostname: "" }] },
      }),
    });

    expect(screen.getByRole("button", { name: `Remove ${esx.ip}` })).toBeInTheDocument();
  });

  it("can accept one system, and nothing once every system is removed", async () => {
    await openReview();

    fireEvent.click(screen.getByRole("button", { name: `Remove ${esx.hostname}` }));
    fireEvent.click(screen.getByRole("button", { name: `Remove ${app.hostname}` }));
    expect(accept()).toHaveTextContent("Accept 1 system");
    expect(accept()).not.toHaveTextContent("systems");

    fireEvent.click(screen.getByRole("button", { name: `Remove ${dc.hostname}` }));
    expect(screen.getByText("No systems left in the proposal")).toBeInTheDocument();
    expect(accept()).toBeDisabled();
  });

  it("places the hosts of a removed subnet by IP", async () => {
    const api = await openReview();

    fireEvent.click(screen.getByRole("button", { name: `Remove ${subnet.cidr}` }));

    expect(screen.getByText(/No subnets proposed; systems are placed in existing COP subnets by IP/)).toBeVisible();
    expect(within(hostRow(0)).getByRole("combobox", { name: "Subnet" })).toHaveValue("");
    const sent = await acceptedProposal(api);
    expect(sent.subnets).toEqual([]);
    expect(sent.hosts.map((h) => h.subnet ?? "")).toEqual(["", "", ""]);
  });

  it("removes links one by one", async () => {
    await openReview();

    fireEvent.click(screen.getByRole("button", { name: `Remove link ${esx.hostname} to ${dc.hostname}` }));
    fireEvent.click(screen.getByRole("button", { name: `Remove link ${app.hostname} to ${dc.hostname}` }));

    expect(screen.getByText("No links proposed.")).toBeInTheDocument();
  });

  it("sends the edited subnet name and host fields", async () => {
    const api = await openReview();
    fireEvent.change(screen.getByRole("textbox", { name: `Name of ${subnet.cidr}` }), { target: { value: "Apps" } });
    const row = hostRow(2);
    fireEvent.change(within(row).getByRole("textbox", { name: "IP address" }), { target: { value: "10.4.1.5" } });
    fireEvent.change(within(row).getByRole("textbox", { name: "Role" }), { target: { value: "Domain controller" } });
    fireEvent.change(within(row).getByRole("combobox", { name: "Subnet" }), { target: { value: subnet.cidr } });
    fireEvent.change(within(row).getByRole("combobox", { name: "Runs on" }), { target: { value: esx.hostname } });
    fireEvent.change(within(hostRow(0)).getByRole("combobox", { name: "Kind" }), {
      target: { value: "network_device" },
    });
    fireEvent.change(within(hostRow(1)).getByRole("combobox", { name: "Kind" }), { target: { value: "" } });

    const sent = await acceptedProposal(api);

    expect(nth(sent.subnets, 0).name).toBe("Apps");
    expect(nth(sent.hosts, 2)).toMatchObject({
      ip: "10.4.1.5",
      role: "Domain controller",
      subnet: subnet.cidr,
      runs_on: esx.hostname,
    });
    expect(nth(sent.hosts, 0).kind).toBe("network_device");
    expect(nth(sent.hosts, 1).kind).toBeUndefined(); // "host" is the default kind
  });

  it("offers a host's own subnet and host it runs on even when the proposal lists neither", async () => {
    const odd = { ...app, subnet: "10.4.8.0/24", runs_on: "ESX-09" };
    await openReview({
      "GET /environment/uploads/:id": upload("proposal_ready", { proposal: { ...proposal, hosts: [odd] } }),
    });

    expect(within(hostRow(0)).getByRole("combobox", { name: "Subnet" })).toHaveValue("10.4.8.0/24");
    expect(within(hostRow(0)).getByRole("combobox", { name: "Runs on" })).toHaveValue("ESX-09");
  });
});

describe("Diagram review: the decision", () => {
  it("accepts the proposal into the COP, reports what it added and forgets the upload", async () => {
    const api = await openReview({
      "POST /environment/uploads/:id/proposal/accept": { systems_created: 2, subnets: 1, links: 1 },
    });

    fireEvent.click(accept());

    await waitFor(() =>
      expect(latestToast()).toHaveTextContent("Accepted into the COP: 2 new systems, 1 subnet, 1 link"),
    );
    expect(api.called(`POST /environment/uploads/${id}/proposal/accept`)[0]?.body).toEqual({ proposal });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(stored()).toEqual([]);
    await waitFor(() => expect(api.called("GET /cop/map")).toHaveLength(2));
  });

  it("shows why accepting failed, reloads the upload and stays open", async () => {
    const api = await openReview({
      "POST /environment/uploads/:id/proposal/accept": reply(409, { detail: "The proposal was already decided" }),
    });

    fireEvent.click(accept());

    await waitFor(() => expect(latestToast()).toHaveTextContent("The proposal was already decided"));
    await waitFor(() => expect(api.called(`GET /environment/uploads/${id}`)).toHaveLength(2));
    expect(screen.getByRole("heading", { name: `Diagram: ${ready.filename}` })).toBeInTheDocument();
  });

  it("discards the proposal after confirming, and forgets the upload", async () => {
    const api = await openReview({ "POST /environment/uploads/:id/proposal/discard": {} });

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    const confirm = screen
      .getByRole("heading", { name: "Discard this proposal?" })
      .closest<HTMLElement>("[role=dialog]")!;
    fireEvent.click(within(confirm).getByRole("button", { name: "Discard" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Proposal discarded"));
    expect(api.called(`POST /environment/uploads/${id}/proposal/discard`)).toHaveLength(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(stored()).toEqual([]);
  });

  it("keeps the discard dialog open with the reason when discarding fails", async () => {
    await openReview({
      "POST /environment/uploads/:id/proposal/discard": reply(409, { detail: "The proposal was already accepted" }),
    });

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    const confirm = screen
      .getByRole("heading", { name: "Discard this proposal?" })
      .closest<HTMLElement>("[role=dialog]")!;
    fireEvent.click(within(confirm).getByRole("button", { name: "Discard" }));

    expect(await within(confirm).findByRole("alert")).toHaveTextContent("The proposal was already accepted");
  });

  it("cannot be discarded while the accept is under way (regression: both decisions shared one busy slot)", async () => {
    const api = await openReview({ "POST /environment/uploads/:id/proposal/accept": pending });
    fireEvent.click(accept());

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(screen.queryByRole("heading", { name: "Discard this proposal?" })).not.toBeInTheDocument();
    expect(api.called(`POST /environment/uploads/${id}/proposal/discard`)).toEqual([]);
  });

  it("cannot be accepted while the discard is under way (regression: both decisions shared one busy slot)", async () => {
    const api = await openReview({ "POST /environment/uploads/:id/proposal/discard": pending });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    const confirm = screen
      .getByRole("heading", { name: "Discard this proposal?" })
      .closest<HTMLElement>("[role=dialog]")!;
    fireEvent.click(within(confirm).getByRole("button", { name: "Discard" }));

    fireEvent.click(accept());

    expect(api.called(`POST /environment/uploads/${id}/proposal/accept`)).toEqual([]);
  });

  it("closes without a decision, keeping the upload in the list", async () => {
    const api = await openReview();

    fireEvent.click(screen.getByText("Close", { selector: "button" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(stored()).toEqual([id]);
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});
