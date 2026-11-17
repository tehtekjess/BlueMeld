import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { makeMe, mockApi, renderPage, reply } from "../../test/render";
import type { EnvUpload, UploadStatus } from "./types";
import { UploadsTable } from "./UploadsTable";
import { proposalOf, upload } from "./envTestKit";

function setup(uploads: EnvUpload[], routes: Record<string, unknown> = {}, refresh = vi.fn(), me = makeMe()) {
  const api = mockApi(routes);
  const onReview = vi.fn();
  renderPage(<UploadsTable uploads={uploads} onReview={onReview} refresh={refresh} />, { me });
  return { api, onReview, refresh };
}

/** Someone whose organization lets cloud models read diagrams. */
const cloudMe = makeMe({ org: { model_policy: "cloud" } });
const SEND_TO_CLOUD = "Send this diagram to a cloud model?";

const row = (filename: string) => screen.getByRole("row", { name: new RegExp(filename.replace(".", "\\.")) });

describe("environment uploads", () => {
  it("says what to upload when there is nothing yet", () => {
    setup([]);

    expect(screen.getByText("No uploads yet")).toBeInTheDocument();
    expect(screen.getByText(/Nothing enters the map until you review it/)).toBeInTheDocument();
  });

  it.each<[UploadStatus, string, string[]]>([
    ["uploaded", "uploaded", ["Build map from this"]],
    ["processing", "processing", []],
    ["proposal_ready", "proposal ready", ["Review"]],
    ["accepted", "accepted", []],
    ["discarded", "discarded", ["Build map from this"]],
    ["failed", "failed", ["Build map from this"]],
  ])("shows an upload that is %s as %j with its actions", (status, badge, actions) => {
    setup([upload({ status })]);

    const r = row("cmdb.csv");
    expect(within(r).getByText(badge)).toBeInTheDocument();
    expect(
      within(r)
        .queryAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(actions);
  });

  it("shows that the map agent is still reading an upload", () => {
    setup([upload({ kind: "diagram", filename: "net.png", status: "processing" })]);

    expect(within(row("net.png")).getByText(/reading…/)).toBeInTheDocument();
  });

  it.each<[Partial<EnvUpload>, string]>([
    [{ kind: "asset_list" }, "Systems list"],
    [{ kind: "diagram", filename: "net.png" }, "Diagram"],
  ])("names the kind of upload %j as %j", (over, kind) => {
    setup([upload(over)]);

    expect(screen.getByRole("cell", { name: kind })).toBeInTheDocument();
  });

  it.each<[number, string]>([
    [0, "0 B"],
    [1023, "1023 B"],
    [1024, "1.0 KB"],
    [2048, "2.0 KB"],
    [1024 * 1024, "1.0 MB"],
  ])("shows an upload of %i bytes as %s", (size, text) => {
    setup([upload({ size })]);

    expect(within(row("cmdb.csv")).getByText(text)).toBeInTheDocument();
  });

  it("marks an organization map, and shows what was proposed and what went wrong", () => {
    setup([
      upload({ target: "organization_map", proposal_summary: "4 machines, 1 subnets, 0 links proposed" }),
      upload({ id: "upl_net", filename: "net.pdf", kind: "diagram", status: "failed", error: "The PDF is encrypted" }),
    ]);

    expect(within(row("cmdb.csv")).getByText("organization map")).toBeInTheDocument();
    expect(within(row("cmdb.csv")).getByText("4 machines, 1 subnets, 0 links proposed")).toBeInTheDocument();
    expect(within(row("net.pdf")).queryByText("organization map")).not.toBeInTheDocument();
    expect(within(row("net.pdf")).getByText("The PDF is encrypted")).toBeInTheDocument();
  });

  it("opens the review of a ready proposal", () => {
    const u = upload({ status: "proposal_ready" });
    const { onReview } = setup([u]);

    fireEvent.click(screen.getByRole("button", { name: "Review" }));

    expect(onReview).toHaveBeenCalledWith(u.id);
  });

  it("builds a map from an upload and opens its review when the proposal is ready", async () => {
    const u = upload();
    const { api, onReview, refresh } = setup([u], {
      "POST /environment/uploads/:id/build-map": { ...u, status: "proposal_ready", proposal: proposalOf() },
    });

    fireEvent.click(screen.getByRole("button", { name: "Build map from this" }));

    await waitFor(() => expect(onReview).toHaveBeenCalledWith(u.id));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(api.called(`POST /environment/uploads/${u.id}/build-map`)).toHaveLength(1);
  });

  describe("a diagram under a cloud model policy", () => {
    const diagram = upload({ id: "upl_net", kind: "diagram", filename: "net.png" });
    // a ready proposal opens the review: no toast outlives the test
    const ready = (u: EnvUpload) => ({
      "POST /environment/uploads/:id/build-map": { ...u, status: "proposal_ready", proposal: proposalOf() },
    });
    const building = ready(diagram);

    it("warns that the image isn't redacted, and sends nothing on Cancel", async () => {
      const { api } = setup([diagram], building, vi.fn(), cloudMe);

      fireEvent.click(screen.getByRole("button", { name: "Build map from this" }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: SEND_TO_CLOUD })).toBeInTheDocument();
      expect(dialog).toHaveTextContent("PII redaction covers text only, so the image is sent as it is");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(api.called(`POST /environment/uploads/${diagram.id}/build-map`)).toHaveLength(0);
    });

    it("builds the map once the person agrees", async () => {
      const { api } = setup(
        [diagram],
        building,
        vi.fn(() => Promise.resolve()),
        cloudMe,
      );

      fireEvent.click(screen.getByRole("button", { name: "Build map from this" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send it" }));

      await waitFor(() => expect(api.called(`POST /environment/uploads/${diagram.id}/build-map`)).toHaveLength(1));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it.each<[string, EnvUpload, ReturnType<typeof makeMe>]>([
      ["a systems list under a cloud policy", upload(), cloudMe],
      ["a diagram under a local policy", diagram, makeMe({ org: { model_policy: "local" } })],
    ])("doesn't ask for %s", async (_what, u, me) => {
      const { api } = setup([u], ready(u), vi.fn(), me);

      fireEvent.click(screen.getByRole("button", { name: "Build map from this" }));

      await waitFor(() => expect(api.called(`POST /environment/uploads/${u.id}/build-map`)).toHaveLength(1));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("asks for one map on a double click (regression: each click asked again)", () => {
    const u = upload();
    const { api } = setup([u], { "POST /environment/uploads/:id/build-map": () => new Promise(() => undefined) });
    const build = screen.getByRole("button", { name: "Build map from this" });

    fireEvent.click(build);
    fireEvent.click(build);

    expect(api.called(`POST /environment/uploads/${u.id}/build-map`)).toHaveLength(1);
    expect(build).toBeDisabled();
  });

  it("asks for one map when Build is clicked again before the list reloads (regression: each click queued a job)", async () => {
    const u = upload();
    const refresh = vi.fn(() => new Promise<void>(() => undefined));
    const { api } = setup(
      [u],
      { "POST /environment/uploads/:id/build-map": { ...u, status: "processing", error: null } },
      refresh,
    );
    const build = screen.getByRole("button", { name: "Build map from this" });

    fireEvent.click(build);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    fireEvent.click(build);

    expect(api.called(`POST /environment/uploads/${u.id}/build-map`)).toHaveLength(1);
    expect(build).toBeDisabled();
  });

  it("says the map agent is reading a diagram it has not finished", async () => {
    const u = upload({ kind: "diagram", filename: "net.png", status: "failed" });
    const { onReview } = setup([u], {
      "POST /environment/uploads/:id/build-map": { ...u, status: "processing", error: null },
    });

    fireEvent.click(screen.getByRole("button", { name: "Build map from this" }));

    expect(await screen.findByText("The map agent is reading the diagram; you will be notified")).toBeInTheDocument();
    expect(onReview).not.toHaveBeenCalled();
  });

  it("shows why a map could not be built", async () => {
    const u = upload({ kind: "diagram", filename: "net.png" });
    const { onReview, refresh } = setup([u], {
      "POST /environment/uploads/:id/build-map": { ...u, status: "failed", error: "No hosts found in the diagram" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Build map from this" }));

    expect(await screen.findByText("No hosts found in the diagram")).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onReview).not.toHaveBeenCalled();
  });

  it("shows the server's reason when building a map fails", async () => {
    const { refresh } = setup([upload()], {
      "POST /environment/uploads/:id/build-map": reply(403, { detail: "Only the team can build maps" }),
    });

    fireEvent.click(screen.getByRole("button", { name: "Build map from this" }));

    expect(await screen.findByText("Only the team can build maps")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });
});
