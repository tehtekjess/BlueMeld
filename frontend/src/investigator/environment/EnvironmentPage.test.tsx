import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { makeMe, mockApi, renderPage, reply } from "../../test/render";
import env from "../../test/fixtures/api/workspace-environment.json";
import releases from "../../test/fixtures/api/workspace-cop-releases.json";
import { EnvironmentPage } from "./EnvironmentPage";

const upload = (over: Record<string, unknown> = {}) => ({
  id: "upl_1",
  filename: "cmdb.csv",
  size: 120,
  kind: "asset_list",
  status: "uploaded",
  target: "workspace",
  created_at: "2026-09-30T10:00:00Z",
  error: null,
  proposal_summary: null,
  ...over,
});
const proposal = {
  hosts: [{ hostname: "NEW-SRV-01", ip: "10.9.1.10", role: "Jump host", subnet: "10.9.1.0/24" }],
  subnets: [{ cidr: "10.9.1.0/24", name: "" }],
  links: [],
  summary: "1 machines, 1 subnets, 0 links proposed",
  source: "csv",
};

function setup(routes: Record<string, unknown> = {}, me = makeMe()) {
  const api = mockApi({
    "GET /workspaces/:ws/environment": env,
    "GET /workspaces/:ws/systems": env.systems,
    "GET /workspaces/:ws/systems/merge-suggestions": [],
    "GET /workspaces/:ws/cop/releases": releases,
    ...routes,
  });
  renderPage(<EnvironmentPage />, { me, path: "/w/:wsId/environment", url: "/w/ws_1/environment" });
  return api;
}

const pick = (label: string, name: string, type: string) =>
  fireEvent.change(screen.getByLabelText(label), {
    target: { files: [new File(["hostname,ip\nNEW-SRV-01,10.9.1.10\n"], name, { type })] },
  });

describe("environment", () => {
  it("puts an imported systems CSV through the review before anything is added (regression: applied at once)", async () => {
    const api = setup({
      "POST /workspaces/:ws/environment/uploads": upload(),
      "POST /environment/uploads/:id/build-map": upload({ status: "proposal_ready", proposal }),
      "GET /environment/uploads/:id": upload({ status: "proposal_ready", proposal }),
    });
    await screen.findByText("Environment");
    pick("Systems CSV", "cmdb.csv", "text/csv");
    expect(await screen.findByText("Map ready: 1 machines, 1 subnets, 0 links proposed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept 1 rows" })).toBeInTheDocument();
    expect(api.called("POST /workspaces/ws_1/environment/systems/import")).toHaveLength(0);
    expect(api.called("POST /environment/uploads/upl_1/proposal/accept")).toHaveLength(0);
  });

  it("shows why an organization map failed instead of 'Reading…' (regression)", async () => {
    const error =
      "The organization's model policy is off, so diagrams cannot be read. Upload a CSV asset list instead.";
    setup({
      "POST /workspaces/:ws/environment/import-organization-map": upload({
        filename: "net.png",
        kind: "diagram",
        status: "failed",
        target: "organization_map",
        error,
      }),
    });
    const button = await screen.findByRole("button", { name: "Import organization map" });
    expect(button.getAttribute("title")).toMatch(/model policy is off/);
    expect(screen.getByLabelText("Organization map")).toHaveAttribute("accept", ".csv,text/csv");
    pick("Organization map", "net.png", "image/png");
    expect((await screen.findAllByText(error)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Reading the organization map/)).not.toBeInTheDocument();
  });

  it.each([
    ["Cancel", 0],
    ["Send it", 1],
  ])("warns before an organization map diagram goes to a cloud model; %s", async (button, sent) => {
    const api = setup(
      {
        "POST /workspaces/:ws/environment/import-organization-map": upload({
          filename: "net.png",
          kind: "diagram",
          status: "processing",
          target: "organization_map",
        }),
      },
      makeMe({ org: { model_policy: "cloud" } }),
    );
    await screen.findByText("Environment");

    pick("Organization map", "net.png", "image/png");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Send this diagram to a cloud model?");
    fireEvent.click(within(dialog).getByRole("button", { name: button }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.called("POST /workspaces/:ws/environment/import-organization-map".replace(":ws", "ws_1"))).toHaveLength(
      sent,
    );
  });

  it("sends an organization map CSV without asking, whatever the model policy", async () => {
    const api = setup(
      {
        "POST /workspaces/:ws/environment/import-organization-map": upload({ target: "organization_map" }),
        "GET /environment/uploads/:id": upload({ status: "proposal_ready", proposal }),
      },
      makeMe({ org: { model_policy: "cloud" } }),
    );
    await screen.findByText("Environment");

    pick("Organization map", "hosts.csv", "text/csv");

    await waitFor(() =>
      expect(api.called("POST /workspaces/ws_1/environment/import-organization-map")).toHaveLength(1),
    );
    expect(screen.queryByRole("heading", { name: "Send this diagram to a cloud model?" })).not.toBeInTheDocument();
  });

  it("accepts diagrams for the organization map when a model may read them", async () => {
    setup({}, makeMe({ org: { model_policy: "cloud" } }));
    await screen.findByText("Environment");
    expect(screen.getByLabelText("Organization map").getAttribute("accept")).toContain("image/png");
  });

  it("shows a failed load as an error instead of an endless spinner", async () => {
    setup({ "GET /workspaces/:ws/environment": reply(500, { detail: "Database is down" }) });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Database is down");
    await waitFor(() => expect(screen.queryByText("Loading…")).not.toBeInTheDocument());
  });
});
