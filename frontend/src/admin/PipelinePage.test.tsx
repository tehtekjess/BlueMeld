import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, renderPage, reply } from "../test/render";
import { PipelinePage } from "./PipelinePage";
import orgFixture from "../test/fixtures/api/admin-organization.json";
import pipeline from "../test/fixtures/api/admin-pipeline.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";
import type { AdminOrg, ApiClientRow, Stage } from "./data";
import { MANAGEMENT_STAGE, stripStage } from "./pipeline/stages";
import { bodyOf, control, findToast } from "./adminTestKit";

const me = meAdmin as unknown as Me;
const org = {
  ...(orgFixture as unknown as AdminOrg),
  labels: { ...orgFixture.labels, intel_cell: "CTIA cell", management: "Exercise control" },
};
const stages = pipeline as Stage[];
const intel = stages.find((s) => s.key === "intel")!;
const mgmt = stages.find((s) => s.owner_role === "management")!;
const client: ApiClientRow = {
  id: "cli_scoring",
  name: "Scoring app",
  scopes: ["reports:read", "reports:review", "actions:approve"],
  workspace_ids: [],
  active: true,
  created_at: "2026-09-01T00:00:00Z",
};
const judging: Stage = {
  id: "stg_judging",
  position: 1,
  key: "judging",
  label: "Judging",
  kind: "external",
  owner_role: null,
  service_client_id: client.id,
  may_approve_actions: true,
};

/** The pipeline page over `saved` stages and `clients`, accepting a save. */
function renderPipeline(
  saved: Stage[] = stages,
  clients: ApiClientRow[] = [client],
  extra: Record<string, unknown> = {},
) {
  const api = mockApi({
    "GET /admin/pipeline": saved,
    "GET /admin/api-clients": clients,
    "GET /admin/organization": org,
    "PUT /admin/pipeline": saved,
    ...extra,
  });
  renderPage(<PipelinePage />, { me, path: "/pipeline" });
  return api;
}

/** The numbered stage card `n` (1 is the Intel cell). */
function stage(n: number): HTMLElement {
  return screen.getByText(String(n), { selector: ".stage-n" }).closest<HTMLElement>(".stage")!;
}

/** Stage card `n`, once the pipeline has loaded. */
async function findStage(n: number): Promise<HTMLElement> {
  return waitFor(() => stage(n));
}

/** Click "Save pipeline". */
async function savePipeline() {
  await userEvent.click(screen.getByRole("button", { name: "Save pipeline" }));
}

/** The stages sent with the PUT. */
function sentStages(api: ReturnType<typeof mockApi>) {
  return bodyOf(api.called("PUT /admin/pipeline")[0]).stages as Stage[];
}

describe("Admin Pipeline page", () => {
  it("offers 'May approve action requests' only on external stages; Management always approves (defect 73)", async () => {
    mockApi({
      "GET /admin/pipeline": [intel, judging, mgmt],
      "GET /admin/api-clients": [client],
      "GET /admin/organization": org,
    });
    renderPage(<PipelinePage />, { me, path: "/pipeline" });
    expect(
      await screen.findByText("Exercise control always approves action requests.", { exact: false }),
    ).toBeInTheDocument();
    const boxes = screen.getAllByRole("checkbox", { name: /May approve action requests/ });
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toBeChecked();
    expect(screen.getByText(/An external stage approves them too only when/)).toBeInTheDocument();
  });

  it("uses the organization's labels in the page text (defect 60)", async () => {
    mockApi({ "GET /admin/pipeline": stages, "GET /admin/api-clients": [], "GET /admin/organization": org });
    renderPage(<PipelinePage />, { me, path: "/pipeline" });
    expect(await screen.findByText(/The CTIA cell always reviews first\./)).toBeInTheDocument();
    expect(
      screen.getByText(/Forwarding a TTP report into Exercise control creates a version of it\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The Intel cell always reviews first/)).not.toBeInTheDocument();
  });

  it("shows a load error instead of an endless spinner", async () => {
    mockApi({
      "GET /admin/pipeline": reply(500, { detail: "Database unavailable" }),
      "GET /admin/api-clients": [],
      "GET /admin/organization": org,
    });
    renderPage(<PipelinePage />, { me, path: "/pipeline" });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the pipeline");
  });

  it("shows a spinner while the pipeline loads, then the stages", async () => {
    renderPipeline();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByText(/The blue team submits a TTP report/)).toBeInTheDocument();
    expect(within(stage(2)).getByText("Accepts")).toBeInTheDocument();
  });

  it("loads the pipeline again from the load error's Try again", async () => {
    let calls = 0;
    mockApi({
      "GET /admin/pipeline": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : stages),
      "GET /admin/api-clients": [],
      "GET /admin/organization": org,
    });
    renderPage(<PipelinePage />, { me, path: "/pipeline" });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/The CTIA cell always reviews first\./)).toBeInTheDocument();
  });
});

describe("Admin Pipeline external stages", () => {
  it("adds an external stage before Management with the first API client, and saves the pipeline", async () => {
    const api = renderPipeline();
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    expect(control("Display label", stage(2))).toHaveValue("Judging");
    expect(within(stage(3)).getByText("Accepts")).toBeInTheDocument();
    await savePipeline();
    await waitFor(() => expect(api.called("PUT /admin/pipeline")).toHaveLength(1));
    expect(sentStages(api)).toEqual([
      stripStage(intel),
      {
        key: "judging",
        label: "Judging",
        kind: "external",
        owner_role: null,
        service_client_id: client.id,
        may_approve_actions: false,
      },
      stripStage(mgmt),
    ]);
    expect(await findToast("Pipeline saved")).toBeInTheDocument();
  });

  it("numbers a second external stage", async () => {
    renderPipeline();
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    await userEvent.click(screen.getByRole("button", { name: "Add external stage" }));
    expect(control("Display label", stage(3))).toHaveValue("External stage 2");
    expect(control("Key", stage(3))).toHaveValue("external_2");
  });

  it("derives a new stage's key from its label", async () => {
    renderPipeline();
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    const label = control("Display label", stage(2));
    await userEvent.clear(label);
    await userEvent.type(label, "Red Team Scoring!", { delay: null });
    expect(control("Key", stage(2))).toHaveValue("red_team_scoring");
  });

  it("keeps a saved stage's key when its label changes", async () => {
    renderPipeline([intel, judging, mgmt]);
    const label = await waitFor(() => control("Display label", stage(2)));
    await userEvent.type(label, " panel", { delay: null });
    expect(control("Key", stage(2))).toHaveValue("judging");
    expect(control("Key", stage(2))).toBeDisabled();
  });

  it("sends the chosen service account and the right to approve action requests", async () => {
    const other: ApiClientRow = { ...client, id: "cli_fusion", name: "Fusion app" };
    const api = renderPipeline(stages, [client, other]);
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    await userEvent.selectOptions(control("Service account", stage(2)), other.id);
    await userEvent.click(within(stage(2)).getByRole("checkbox", { name: /May approve action requests/ }));
    await savePipeline();
    await waitFor(() => expect(api.called("PUT /admin/pipeline")).toHaveLength(1));
    expect(sentStages(api)[1]).toMatchObject({ service_client_id: other.id, may_approve_actions: true });
  });

  it("marks service accounts that lack reports:review or are inactive", async () => {
    const reader: ApiClientRow = { ...client, id: "cli_reader", name: "Reader", scopes: ["reports:read"] };
    const off: ApiClientRow = { ...client, id: "cli_off", name: "Old scorer", active: false };
    renderPipeline([intel, judging, mgmt], [client, reader, off]);
    const select = await waitFor(() => control("Service account", stage(2)));
    expect([...(select as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      "Choose…",
      client.name,
      "Reader (missing reports:review)",
      "Old scorer (inactive)",
    ]);
  });

  it("shows the API clients' load error in place of the service account list", async () => {
    renderPipeline([intel, judging, mgmt], [client], {
      "GET /admin/api-clients": reply(500, { detail: "Database unavailable" }),
    });

    const error = await within(await findStage(2)).findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the API clients");
    expect(error).toHaveTextContent("Database unavailable");
    expect(screen.queryByText(/Create an API client with reports:review/)).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Choose…" })).not.toBeInTheDocument();
  });

  it("loads the API clients again from the load error's Try again, the saved one chosen", async () => {
    const api = renderPipeline([intel, judging, mgmt], [client], { "GET /admin/api-clients": failOnce([client]) });
    const error = await within(await findStage(2)).findByTestId("load-error");

    await userEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await waitFor(() => control("Service account", stage(2)))).toHaveValue(client.id);
    expect(api.called("GET /admin/api-clients")).toHaveLength(2);
  });

  it("refuses an external stage without a service account, and says to create one first", async () => {
    const api = renderPipeline(stages, []);
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    expect(screen.getByText("Create an API client with reports:review under Integrations first")).toBeVisible();
    await savePipeline();
    expect(await screen.findByText('External stage "Judging" needs a service account')).toBeInTheDocument();
    expect(api.called("PUT /admin/pipeline")).toHaveLength(0);
  });

  it("refuses an account chosen and then unset", async () => {
    const api = renderPipeline([intel, judging, mgmt]);
    await userEvent.selectOptions(await waitFor(() => control("Service account", stage(2))), "");
    await savePipeline();
    expect(await screen.findByText('External stage "Judging" needs a service account')).toBeInTheDocument();
    expect(api.called("PUT /admin/pipeline")).toHaveLength(0);
  });

  it("refuses two stages with the same key", async () => {
    const api = renderPipeline();
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    await userEvent.click(screen.getByRole("button", { name: "Add external stage" }));
    const key = control("Key", stage(3));
    await userEvent.clear(key);
    await userEvent.type(key, "judging", { delay: null });
    await savePipeline();
    expect(await screen.findByText('Duplicate key "judging"')).toBeInTheDocument();
    expect(api.called("PUT /admin/pipeline")).toHaveLength(0);
  });

  it("refuses a stage without a key", async () => {
    const api = renderPipeline();
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    await userEvent.clear(control("Key", stage(2)));
    await savePipeline();
    expect(await screen.findByText("Stage 2 needs a key")).toBeInTheDocument();
    expect(api.called("PUT /admin/pipeline")).toHaveLength(0);
  });
});

describe("Admin Pipeline order", () => {
  it("never moves a stage above the Intel cell, nor the last one down", async () => {
    renderPipeline([intel, judging, mgmt]);
    await screen.findByText(/The CTIA cell always reviews first\./);
    expect(within(stage(1)).queryByRole("button", { name: "Move up" })).not.toBeInTheDocument();
    expect(within(stage(2)).getByRole("button", { name: "Move up" })).toBeDisabled();
    expect(within(stage(3)).getByRole("button", { name: "Move down" })).toBeDisabled();
  });

  it("refuses Management anywhere but last, in the organization's words", async () => {
    const api = renderPipeline([intel, judging, mgmt]);
    await userEvent.click(within(await findStage(2)).getByRole("button", { name: "Move down" }));
    expect(within(stage(3)).getByText("Accepts")).toBeInTheDocument();
    expect(control("Display label", stage(3))).toHaveValue(judging.label);
    await savePipeline();
    expect(await screen.findByText("Exercise control must be the last stage")).toBeInTheDocument();
    expect(api.called("PUT /admin/pipeline")).toHaveLength(0);
  });

  it("moves a stage back up", async () => {
    const api = renderPipeline([intel, judging, mgmt]);
    await userEvent.click(within(await findStage(2)).getByRole("button", { name: "Move down" }));
    await userEvent.click(within(stage(3)).getByRole("button", { name: "Move up" }));
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save pipeline" })).toBeDisabled();
    expect(api.called("PUT /admin/pipeline")).toHaveLength(0);
  });

  it("removes Management and offers to add it back, last", async () => {
    const api = renderPipeline([intel, judging, mgmt]);
    await userEvent.click(within(await findStage(3)).getByRole("button", { name: "Remove stage" }));
    expect(within(stage(2)).getByText("Accepts")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add Exercise control stage" }));
    expect(screen.queryByRole("button", { name: "Add Exercise control stage" })).not.toBeInTheDocument();
    await savePipeline();
    await waitFor(() => expect(api.called("PUT /admin/pipeline")).toHaveLength(1));
    expect(sentStages(api)).toEqual([stripStage(intel), stripStage(judging), { ...MANAGEMENT_STAGE }]);
  });

  it("discards the changes and the errors", async () => {
    renderPipeline(stages, []);
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    await savePipeline();
    await screen.findByText('External stage "Judging" needs a service account');
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByText("External service")).not.toBeInTheDocument();
    expect(screen.queryByText('External stage "Judging" needs a service account')).not.toBeInTheDocument();
  });

  it("shows the server's refusal and keeps the edits", async () => {
    renderPipeline([intel, judging, mgmt], [client], {
      "PUT /admin/pipeline": reply(409, { detail: "Stages cannot be removed while TTP reports are in review" }),
    });
    await userEvent.click(within(await findStage(2)).getByRole("button", { name: "Remove stage" }));
    await savePipeline();
    expect(await screen.findByText("Stages cannot be removed while TTP reports are in review")).toBeInTheDocument();
    expect(screen.queryByText("External service")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save pipeline" })).toBeEnabled();
  });
});

describe("Admin Pipeline: refreshes", () => {
  it("regression: keeps an unsaved stage when the pipeline reloads with another admin's change", async () => {
    let saved = stages;
    mockApi({
      "GET /admin/pipeline": () => saved,
      "GET /admin/api-clients": [client],
      "GET /admin/organization": org,
    });
    const { client: qc } = renderPage(<PipelinePage />, { me, path: "/pipeline" });
    await userEvent.click(await screen.findByRole("button", { name: "Add external stage" }));
    expect(screen.getByDisplayValue("Judging")).toBeInTheDocument();

    saved = stages.map((s) => (s.key === "intel" ? { ...s, label: "Renamed elsewhere" } : s));
    await qc.invalidateQueries({ queryKey: ["admin", "pipeline"] }); // what a window-focus refetch does

    expect(screen.getByDisplayValue("Judging")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save pipeline" })).toBeEnabled();
  });
});
