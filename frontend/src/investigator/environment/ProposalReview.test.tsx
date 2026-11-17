import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { mockApi, nth, renderPage, reply } from "../../test/render";
import { ProposalReview } from "./ProposalReview";
import type { EnvUpload, MapProposal } from "./types";
import { proposalOf, systemNamed, upload } from "./envTestKit";

/** What the review posts to …/proposal/accept. */
interface AcceptBody {
  proposal: MapProposal;
}

const ready = (over: Partial<EnvUpload> = {}) => upload({ status: "proposal_ready", proposal: proposalOf(), ...over });
const u = ready();

function setup(routes: Record<string, unknown> = {}, workspaceLabel = "Workspace") {
  const api = mockApi({
    "GET /environment/uploads/:id": u,
    "POST /environment/uploads/:id/proposal/accept": { systems_created: 1, subnets: 1, links: 1 },
    "POST /environment/uploads/:id/proposal/discard": {},
    ...routes,
  });
  const onClose = vi.fn();
  const onDone = vi.fn();
  renderPage(<ProposalReview uploadId={u.id} onClose={onClose} onDone={onDone} workspaceLabel={workspaceLabel} />);
  return { api, onClose, onDone };
}

const acceptBody = (api: ReturnType<typeof mockApi>) =>
  nth(api.called(`POST /environment/uploads/${u.id}/proposal/accept`), 0).body as AcceptBody;
const hostRows = () => screen.getAllByRole("row").slice(1);

describe("map proposal review", () => {
  it("shows a spinner and nothing to accept while the proposal loads", () => {
    setup({ "GET /environment/uploads/:id": () => new Promise(() => undefined) });

    expect(screen.getByRole("heading", { name: "Map proposal" })).toBeInTheDocument();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept 0 rows" })).toBeDisabled();
  });

  it("shows a failed load with a way to try again", async () => {
    let answer: unknown = reply(500, { detail: "Upload store unavailable" });
    setup({ "GET /environment/uploads/:id": () => answer });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the proposal");
    expect(screen.getByTestId("load-error")).toHaveTextContent("Upload store unavailable");
    answer = u;

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` })).toBeInTheDocument();
  });

  it("lists each proposed machine in editable rows, marking those that are already systems", async () => {
    setup();

    await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` });

    const [fresh, existing] = hostRows();
    expect(within(fresh!).getByRole("textbox", { name: "Hostname" })).toHaveValue("NEW-SRV-01");
    expect(within(fresh!).queryByText("exists")).not.toBeInTheDocument();
    expect(within(existing!).getByRole("textbox", { name: "Hostname" })).toHaveValue(systemNamed("DC-01").label);
    expect(within(existing!).getByText("exists")).toHaveAttribute("title", "Already a system: the row updates it");
    expect(within(existing!).getByText("blue")).toBeInTheDocument();
    expect(within(existing!).getByRole("combobox", { name: "Kind" })).toHaveValue("");
  });

  it("marks a machine the diagram matched to a map node as existing", async () => {
    const host = { hostname: "FW-01", existing_node_id: "node_fw" };
    setup({ "GET /environment/uploads/:id": ready({ proposal: { ...proposalOf(), hosts: [host] } }) });

    expect(await screen.findByText("exists")).toBeInTheDocument();
  });

  it("lists the proposed subnets and links under the table", async () => {
    setup();

    expect(await screen.findByText("Subnets: 10.9.1.0/24")).toBeInTheDocument();
    expect(screen.getByText(/Links: 1/)).toHaveTextContent(`Links: 1 (NEW-SRV-01→${systemNamed("DC-01").label})`);
  });

  it.each<[number, boolean]>([
    [6, false],
    [7, true],
  ])("with %i links, names the first six and says whether there are more (%s)", async (count, more) => {
    const links = Array.from({ length: count }, (_, i) => ({ from: `H${i}`, to: "CORE" }));
    setup({ "GET /environment/uploads/:id": ready({ proposal: { ...proposalOf(), links } }) });

    const line = await screen.findByText(new RegExp(`Links: ${count}`));

    expect(line).toHaveTextContent("H5→CORE");
    expect(line).not.toHaveTextContent("H6→CORE");
    expect(line.textContent.endsWith("…)")).toBe(more);
  });

  it("leaves out the subnet and link lines when none are proposed", async () => {
    setup({
      "GET /environment/uploads/:id": ready({ proposal: { hosts: proposalOf().hosts, summary: "2 machines" } }),
    });

    await screen.findByRole("heading", { name: "Map ready: 2 machines" });

    expect(screen.queryByText(/Subnets:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Links:/)).not.toBeInTheDocument();
  });

  it("offers nothing to accept when a proposal has no machines", async () => {
    setup({ "GET /environment/uploads/:id": ready({ proposal: { summary: "nothing found" } }) });

    await screen.findByRole("heading", { name: "Map ready: nothing found" });

    expect(hostRows()).toEqual([]);
    expect(screen.getByRole("button", { name: "Accept 0 rows" })).toBeInTheDocument();
  });

  it.each<[Partial<EnvUpload>, string, string]>([
    [{}, "Workspace", "Nothing enters the workspace map until you accept."],
    [{}, "Blue Cell", "Nothing enters the blue cell map until you accept."],
    [{ target: "organization_map" }, "Workspace", "Accepted rows are placed in blue space."],
  ])("says where accepted rows go (%j, %s)", async (over, label, text) => {
    setup({ "GET /environment/uploads/:id": ready(over) }, label);

    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("accepts the rows as edited, keeping the rest of the proposal", async () => {
    const { api } = setup();
    await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` });
    const first = nth(hostRows(), 0);
    fireEvent.change(within(first).getByRole("textbox", { name: "Role" }), { target: { value: "Bastion" } });
    fireEvent.change(within(first).getByRole("combobox", { name: "Kind" }), { target: { value: "vm" } });

    fireEvent.click(screen.getByRole("button", { name: "Accept 2 rows" }));

    await waitFor(() => expect(api.called(`POST /environment/uploads/${u.id}/proposal/accept`)).toHaveLength(1));
    const sent = acceptBody(api).proposal;
    const [fresh, existing] = proposalOf().hosts!;
    expect(sent.hosts).toEqual([{ ...fresh, role: "Bastion", kind: "vm" }, existing]);
    expect({ ...sent, hosts: [] }).toEqual({ ...proposalOf(), hosts: [] });
  });

  it("leaves a removed row out of the accept", async () => {
    const { api } = setup();
    await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` });

    fireEvent.click(within(nth(hostRows(), 0)).getByRole("button", { name: "Remove row" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept 1 rows" }));

    await waitFor(() => expect(api.called(`POST /environment/uploads/${u.id}/proposal/accept`)).toHaveLength(1));
    expect(acceptBody(api).proposal.hosts!.map((h) => h.hostname)).toEqual([systemNamed("DC-01").label]);
  });

  it.each<[Record<string, number>, string]>([
    [{ systems_created: 3, subnets: 2, links: 4 }, "Accepted: 3 new systems, 2 subnets, 4 links"],
    [{}, "Accepted: 0 new systems, 0 subnets, 0 links"],
  ])("says what the accept created (%j) and closes", async (result, text) => {
    const { onClose, onDone } = setup({ "POST /environment/uploads/:id/proposal/accept": result });
    await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` });

    fireEvent.click(screen.getByRole("button", { name: "Accept 2 rows" }));

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open with the reason when the accept fails", async () => {
    const { onClose, onDone } = setup({
      "POST /environment/uploads/:id/proposal/accept": reply(409, { detail: "This proposal was already decided" }),
    });
    await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` });

    fireEvent.click(screen.getByRole("button", { name: "Accept 2 rows" }));

    expect(await screen.findByText("This proposal was already decided")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept 2 rows" })).toBeEnabled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("runs Accept and Discard one at a time (regression: Discard could land after Accept)", async () => {
    const { api } = setup({ "POST /environment/uploads/:id/proposal/accept": () => new Promise(() => undefined) });
    await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` });

    fireEvent.click(screen.getByRole("button", { name: "Accept 2 rows" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept 2 rows" }));

    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled();
    expect(api.called(`POST /environment/uploads/${u.id}/proposal/accept`)).toHaveLength(1);
    expect(api.called(`POST /environment/uploads/${u.id}/proposal/discard`)).toEqual([]);
  });

  it("discards the proposal and closes", async () => {
    const { api, onClose, onDone } = setup();
    await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` });

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(api.called(`POST /environment/uploads/${u.id}/proposal/discard`)).toHaveLength(1);
    expect(api.called(`POST /environment/uploads/${u.id}/proposal/accept`)).toEqual([]);
  });

  it("stays open with the reason when the discard fails (regression: it closed as if it had worked)", async () => {
    const { onClose, onDone } = setup({
      "POST /environment/uploads/:id/proposal/discard": reply(409, { detail: "Already accepted" }),
    });
    await screen.findByRole("heading", { name: `Map ready: ${u.proposal!.summary}` });

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(await screen.findByText("Already accepted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
