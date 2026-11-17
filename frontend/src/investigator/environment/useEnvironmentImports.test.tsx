import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { makeMe, reply } from "../../test/render";
import { proposalOf, renderEnvironment, upload, WS } from "./envTestKit";

const csv = () => new File(["hostname,ip\nNEW-SRV-01,10.9.1.10\n"], "cmdb.csv", { type: "text/csv" });
const png = () => new File([new Uint8Array([137, 80, 78, 71])], "net.png", { type: "image/png" });
const pick = (label: string, file: File) =>
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });

const WORKSPACE_UPLOAD = `POST /workspaces/${WS}/environment/uploads`;
const ORG_MAP_UPLOAD = `POST /workspaces/${WS}/environment/import-organization-map`;
const diagram = upload({ id: "upl_net", filename: "net.png", kind: "diagram" });

describe("environment uploads from the page header", () => {
  it("shows the uploads after a systems CSV is uploaded, and says why no map came of it", async () => {
    const { api } = renderEnvironment({
      "POST /workspaces/:ws/environment/uploads": upload(),
      "POST /environment/uploads/:id/build-map": upload({ status: "failed", error: "No hostname column" }),
    });
    await screen.findByText("Environment");

    pick("Systems CSV", csv());

    expect(await screen.findByText("No hostname column")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Uploads/ })).toHaveAttribute("aria-selected", "true");
    expect(api.called(`POST /environment/uploads/${upload().id}/build-map`)).toHaveLength(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens no review when the CSV reader proposes nothing and gives no reason", async () => {
    const { api } = renderEnvironment({
      "POST /workspaces/:ws/environment/uploads": upload(),
      "POST /environment/uploads/:id/build-map": upload(),
    });
    await screen.findByText("Environment");

    pick("Systems CSV", csv());

    await waitFor(() => expect(api.called(`POST /environment/uploads/${upload().id}/build-map`)).toHaveLength(1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows why a systems CSV was refused and builds nothing", async () => {
    const { api } = renderEnvironment({
      "POST /workspaces/:ws/environment/uploads": reply(413, { detail: "The file is over 25 MB" }),
    });
    await screen.findByText("Environment");

    pick("Systems CSV", csv());

    expect(await screen.findByText("The file is over 25 MB")).toBeInTheDocument();
    expect(api.calls.filter((c) => c.path.endsWith("/build-map"))).toEqual([]);
    expect(screen.getByRole("tab", { name: /^Systems/ })).toHaveAttribute("aria-selected", "true");
  });

  it("uploads a diagram for the workspace and shows it under Uploads", async () => {
    const { api } = renderEnvironment({ "POST /workspaces/:ws/environment/uploads": diagram });
    await screen.findByText("Environment");

    pick("Diagram or list", png());

    expect(await screen.findByText("Uploaded")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Uploads/ })).toHaveAttribute("aria-selected", "true");
    expect(api.called(WORKSPACE_UPLOAD)).toHaveLength(1);
    expect(api.called(ORG_MAP_UPLOAD)).toEqual([]);
    expect(api.called(WORKSPACE_UPLOAD)[0]?.body).toBeInstanceOf(FormData);
  });

  it("opens the review at once when an upload is read straight away", async () => {
    const ready = upload({ status: "proposal_ready", proposal: proposalOf() });
    renderEnvironment({
      "POST /workspaces/:ws/environment/uploads": ready,
      "GET /environment/uploads/:id": ready,
    });
    await screen.findByText("Environment");

    pick("Diagram or list", csv());

    expect(await screen.findByRole("heading", { name: `Map ready: ${ready.proposal!.summary}` })).toBeInTheDocument();
  });

  it("says the organization map is being read before anything is placed", async () => {
    const { api } = renderEnvironment(
      {
        "POST /workspaces/:ws/environment/import-organization-map": {
          ...diagram,
          status: "processing",
          target: "organization_map",
        },
      },
      makeMe({ org: { model_policy: "cloud" } }),
    );
    await screen.findByText("Environment");

    pick("Organization map", png());
    // the policy sends diagrams to a cloud model: the person agrees first (see EnvironmentPage.test.tsx)
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Send it" }));

    expect(
      await screen.findByText("Reading the organization map; you will review it before anything is placed"),
    ).toBeInTheDocument();
    expect(api.called(ORG_MAP_UPLOAD)).toHaveLength(1);
    expect(api.called(WORKSPACE_UPLOAD)).toEqual([]);
  });

  it("says the organization map could not be read when the server gives no reason", async () => {
    renderEnvironment({
      "POST /workspaces/:ws/environment/import-organization-map": {
        ...upload(),
        status: "failed",
        target: "organization_map",
      },
    });
    await screen.findByText("Environment");

    pick("Organization map", csv());

    expect(await screen.findByText("The organization map could not be read")).toBeInTheDocument();
  });

  it("shows why an organization map upload was refused", async () => {
    renderEnvironment({
      "POST /workspaces/:ws/environment/import-organization-map": reply(403, {
        detail: "Only the workspace lead can import the organization map",
      }),
    });
    await screen.findByText("Environment");

    pick("Organization map", csv());

    expect(await screen.findByText("Only the workspace lead can import the organization map")).toBeInTheDocument();
  });

  it("uploads nothing when the file picker is closed without a file", async () => {
    const { api } = renderEnvironment();
    await screen.findByText("Environment");

    fireEvent.change(screen.getByLabelText("Systems CSV"), { target: { files: [] } });

    expect(api.calls.filter((c) => c.method === "POST")).toEqual([]);
  });
});
