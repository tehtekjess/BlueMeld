import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, latestToast, mockApi, reply } from "../../test/render";
import { INTEL_STORAGE } from "../keys";
import type { Me } from "@shared/types";
import { copRoutes, fieldControl, lead, renderCop, upload } from "./copTestKit";

const pending = () => new Promise<never>(() => undefined);
const csv = new File(["hostname,ip\nDC-02,10.4.1.6\n"], "cmdb.csv", { type: "text/csv" });
const png = new File(["png"], "network-diagram.png", { type: "image/png" });
const dialog = () => screen.getByRole("dialog");
const stored = (): unknown => JSON.parse(localStorage.getItem(INTEL_STORAGE.pendingUploads) || "null");
const uploadsPanel = async () => (await screen.findByRole("heading", { name: "Diagram uploads" })).closest("section")!;

/** The Intel lead of an organization whose model policy lets cloud models read diagrams. */
const cloudLead: Me = { ...lead, org: { ...lead.org, model_policy: "cloud" } };
const SEND_TO_CLOUD = "Send this diagram to a cloud model?";
/** The cloud warning, while it is open. */
const warning = async () =>
  (await screen.findByRole("heading", { name: SEND_TO_CLOUD })).closest<HTMLElement>(".modal")!;

/** Open the build dialog on the COP page. */
async function openBuild(routes: Record<string, unknown> = {}, me: Me = lead) {
  const api = mockApi(copRoutes(routes));
  renderCop("/cop", me);
  fireEvent.click(await screen.findByRole("button", { name: "Build from a CSV or diagram" }));
  return api;
}

function choose(file: File) {
  fireEvent.change(fieldControl(dialog(), "CSV asset list or network diagram"), { target: { files: [file] } });
}

/** Render the COP page with these uploads remembered from an earlier visit. */
function renderWithPending(ids: string[], routes: Record<string, unknown>, me: Me = lead) {
  localStorage.setItem(INTEL_STORAGE.pendingUploads, JSON.stringify(ids));
  const api = mockApi(copRoutes(routes));
  renderCop("/cop", me);
  return api;
}

describe("Build the COP", () => {
  it("cannot build before a file is chosen", async () => {
    await openBuild();

    expect(within(dialog()).getByRole("button", { name: "Build" })).toBeDisabled();
    expect(dialog()).toHaveTextContent("hostname | host | name");
  });

  it("uploads a CSV, applies it at once and reports what it added", async () => {
    const api = await openBuild({
      "POST /cop/build": { upload: upload("accepted"), systems_created: 3, subnets: 2, links: 4 },
    });
    choose(csv);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));

    expect(await within(dialog()).findByText(/Added 3 new COP systems, 2 subnets, and 4 links\./)).toBeVisible();
    expect((api.called("POST /cop/build")[0]?.body as FormData).get("file")).toBe(csv);
    expect(within(dialog()).queryByRole("button", { name: "Build" })).not.toBeInTheDocument();
    await waitFor(() => expect(api.called("GET /cop/map")).toHaveLength(2));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("speaks of one system, subnet and link in the singular, and of missing counts as none", async () => {
    await openBuild({ "POST /cop/build": { upload: upload("accepted"), systems_created: 1, links: 1 } });
    choose(csv);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));

    expect(await within(dialog()).findByText(/Added 1 new COP system, 0 subnets, and 1 link\./)).toBeVisible();
  });

  it("keeps the dialog open and shows why when the file is refused", async () => {
    await openBuild({ "POST /cop/build": reply(422, { detail: "The CSV has no hostname or IP column" }) });
    choose(csv);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));

    expect(await screen.findByText("The CSV has no hostname or IP column")).toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: "Build" })).toBeEnabled();
  });

  it("sends a diagram to the map agent and lists the upload while it is read", async () => {
    await openBuild({
      "POST /cop/build": { upload: upload("processing") },
      "GET /environment/uploads/:id": upload("processing"),
    });
    choose(png);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));

    expect(await screen.findByText(/Diagram uploaded; the map agent is reading it/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await within(await uploadsPanel()).findByText("reading")).toBeInTheDocument();
    expect(await uploadsPanel()).toHaveTextContent("this page checks every few seconds");
    expect(stored()).toEqual([upload("processing").id]);
  });

  it("opens the review at once when the diagram's proposal is ready", async () => {
    await openBuild({
      "POST /cop/build": { upload: upload("proposal_ready") },
      "GET /environment/uploads/:id": upload("proposal_ready"),
    });
    choose(png);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));

    expect(await screen.findByRole("heading", { name: `Diagram: ${png.name}` })).toBeInTheDocument();
  });

  it.each([
    ["the map agent's reason", upload("failed").error, upload("failed").error!],
    ["a general message without one", null, "The diagram could not be read"],
  ])("says when a diagram could not be read, with %s", async (_case, error, message) => {
    await openBuild({
      "POST /cop/build": { upload: upload("failed", { error }) },
      "GET /environment/uploads/:id": upload("failed", { error }),
    });
    choose(png);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(message));
    expect(await within(await uploadsPanel()).findByText("failed")).toBeInTheDocument();
  });
});

describe("Build the COP from a diagram under a cloud model policy", () => {
  const building = {
    "POST /cop/build": { upload: upload("processing") },
    "GET /environment/uploads/:id": upload("processing"),
  };

  it("warns that the image isn't redacted, and sends nothing on Cancel", async () => {
    const api = await openBuild(building, cloudLead);
    choose(png);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));
    const asked = await warning();
    expect(asked).toHaveTextContent("PII redaction covers text only, so the image is sent as it is");
    fireEvent.click(within(asked).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("heading", { name: SEND_TO_CLOUD })).not.toBeInTheDocument());
    expect(api.called("POST /cop/build")).toHaveLength(0);
    expect(screen.getByRole("heading", { name: "Build the COP" })).toBeInTheDocument();
  });

  it("uploads the diagram once the person agrees", async () => {
    const api = await openBuild(building, cloudLead);
    choose(png);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));
    fireEvent.click(within(await warning()).getByRole("button", { name: "Send it" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(/Diagram uploaded; the map agent is reading it/));
    expect(api.called("POST /cop/build")).toHaveLength(1);
  });

  it("applies a CSV without asking", async () => {
    const api = await openBuild(
      { "POST /cop/build": { upload: upload("accepted"), systems_created: 1, subnets: 0, links: 0 } },
      cloudLead,
    );
    choose(csv);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));

    await waitFor(() => expect(api.called("POST /cop/build")).toHaveLength(1));
    expect(screen.queryByRole("heading", { name: SEND_TO_CLOUD })).not.toBeInTheDocument();
  });

  it.each([
    ["Cancel", 0],
    ["Send it", 1],
  ])("asks before reading a failed diagram again; %s", async (button, sent) => {
    const id = upload("failed").id;
    const api = renderWithPending(
      [id],
      {
        "GET /environment/uploads/:id": upload("failed"),
        "POST /environment/uploads/:id/build-map": upload("processing"),
      },
      cloudLead,
    );

    fireEvent.click(await within(await uploadsPanel()).findByRole("button", { name: "Try again" }));
    fireEvent.click(within(await warning()).getByRole("button", { name: button }));

    await waitFor(() => expect(screen.queryByRole("heading", { name: SEND_TO_CLOUD })).not.toBeInTheDocument());
    expect(api.called(`POST /environment/uploads/${id}/build-map`)).toHaveLength(sent);
  });
});

describe("Pending diagram uploads", () => {
  const id = upload("processing").id;

  it("shows each remembered upload loading", async () => {
    renderWithPending([id], { "GET /environment/uploads/:id": pending });

    expect(await within(await uploadsPanel()).findByText("Loading upload…")).toBeInTheDocument();
  });

  it("offers a ready proposal for review, with its summary", async () => {
    const ready = upload("proposal_ready");
    renderWithPending([id], { "GET /environment/uploads/:id": ready });

    const panel = await uploadsPanel();
    expect(await within(panel).findByText("ready to review")).toBeInTheDocument();
    expect(panel).toHaveTextContent(ready.proposal_summary!);
    fireEvent.click(within(panel).getByRole("button", { name: "Review" }));
    expect(await screen.findByRole("heading", { name: `Diagram: ${ready.filename}` })).toBeInTheDocument();
  });

  it("says a proposal is ready when it has no summary", async () => {
    renderWithPending([id], { "GET /environment/uploads/:id": upload("proposal_ready", { proposal_summary: null }) });

    expect(await within(await uploadsPanel()).findByText("Proposal ready")).toBeInTheDocument();
  });

  it("asks the map agent to read a failed diagram again", async () => {
    const api = renderWithPending([id], {
      "GET /environment/uploads/:id": upload("failed"),
      "POST /environment/uploads/:id/build-map": upload("processing"),
    });
    const panel = await uploadsPanel();
    expect(await within(panel).findByText(upload("failed").error!)).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Try again" }));

    expect(await within(panel).findByText("reading")).toBeInTheDocument();
    expect(api.called(`POST /environment/uploads/${id}/build-map`)).toHaveLength(1);
  });

  it.each([
    ["the diagram fails again", upload("failed", { error: "Still unreadable" }), "Still unreadable"],
    ["it fails again without a reason", upload("failed", { error: null }), "The diagram could not be read"],
    ["the retry is refused", reply(409, { detail: "The model policy is off" }), "The model policy is off"],
  ])("says so when %s", async (_case, answer, message) => {
    renderWithPending([id], {
      "GET /environment/uploads/:id": upload("failed"),
      "POST /environment/uploads/:id/build-map": answer,
    });

    fireEvent.click(await within(await uploadsPanel()).findByRole("button", { name: "Try again" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent(message));
  });

  it.each([
    ["deleted", reply(404, { detail: "Not found" })],
    ["accepted", upload("accepted")],
    ["discarded", upload("discarded")],
  ])("forgets an upload that was %s", async (_case, answer) => {
    const api = renderWithPending([id], { "GET /environment/uploads/:id": answer });

    await waitFor(() => expect(stored()).toEqual([]));
    expect(screen.queryByRole("heading", { name: "Diagram uploads" })).not.toBeInTheDocument();
    expect(api.called(`GET /environment/uploads/${id}`)).toHaveLength(1);
  });

  it("shows why an upload could not be loaded, and forgets it on request", async () => {
    renderWithPending([id], { "GET /environment/uploads/:id": reply(500, { detail: "Server error" }) });

    expect(await within(await uploadsPanel()).findByText("Could not load an upload: Server error")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Forget this upload" }));

    expect(screen.queryByRole("heading", { name: "Diagram uploads" })).not.toBeInTheDocument();
    expect(stored()).toEqual([]);
  });

  it("loads an upload again on Try again", async () => {
    const api = renderWithPending([id], { "GET /environment/uploads/:id": failOnce(upload("proposal_ready")) });
    const panel = await uploadsPanel();
    await within(panel).findByText("Could not load an upload: Server error");

    fireEvent.click(within(panel).getByRole("button", { name: "Try again" }));

    expect(await within(panel).findByText("ready to review")).toBeInTheDocument();
    expect(within(panel).queryByText(/Could not load an upload/)).not.toBeInTheDocument();
    expect(api.called(`GET /environment/uploads/${id}`)).toHaveLength(2);
  });

  it("removes an upload from the list without deleting it", async () => {
    const api = renderWithPending([id, "upl_other"], { "GET /environment/uploads/:id": upload("processing") });
    await within(await uploadsPanel()).findAllByText("reading");

    fireEvent.click(screen.getAllByRole("button", { name: "Remove from this list" })[0]!);

    expect(stored()).toEqual(["upl_other"]);
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it.each([
    ["not JSON", "{"],
    ["not a list", JSON.stringify({ id: "upl_1" })],
    ["a list without ids", JSON.stringify([1, null])],
  ])("lists nothing when the remembered uploads are %s", async (_case, value) => {
    localStorage.setItem(INTEL_STORAGE.pendingUploads, value);
    const api = mockApi(copRoutes());
    renderCop();

    await waitFor(() => expect(api.called("GET /cop/map")).toHaveLength(1));
    expect(screen.queryByRole("heading", { name: "Diagram uploads" })).not.toBeInTheDocument();
  });

  it("still lists a new upload for this visit when browser storage is unavailable", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    await openBuild({
      "POST /cop/build": { upload: upload("processing") },
      "GET /environment/uploads/:id": upload("processing"),
    });
    choose(png);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Build" }));

    expect(await within(await uploadsPanel()).findByText("reading")).toBeInTheDocument();
  });
});
