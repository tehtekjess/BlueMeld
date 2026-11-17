import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { makeMe, mockApi, nth, renderPage } from "../../test/render";
import recorded from "../../test/fixtures/api/workspace-cop-releases.json";
import diff from "../../test/fixtures/api/workspace-cop-diff.json";
import type { WorkspaceRelease } from "@shared/types";
import { qk } from "../data";
import { CopNotice } from "./CopNotice";

const WS = nth(makeMe().workspaces, 0).id;
const current = nth(recorded, 0) as WorkspaceRelease;
/** A newer release with three new systems and one changed, not yet imported. */
const newer: WorkspaceRelease = {
  ...current,
  id: "copr_newer",
  number: current.number + 1,
  title: "COP v1: adversary infrastructure",
  imported_at: null,
  pending: { new: 3, changed: 1, same: 11 },
};

function setup(releases: () => WorkspaceRelease[]) {
  const api = mockApi({
    "GET /workspaces/:ws/cop/releases": releases,
    "GET /workspaces/:ws/cop/releases/:rid/diff": {
      ...diff,
      release: { ...diff.release, id: newer.id, number: newer.number },
    },
  });
  const page = renderPage(<CopNotice wsId={WS} />);
  return { api, ...page };
}

const notice = () => screen.queryByText(/^COP release v\d+ available:/)?.closest('[role="status"]') ?? null;
const dismiss = () => fireEvent.click(screen.getByRole("button", { name: "Dismiss for now" }));

describe("COP release notice", () => {
  it("announces the newest release that needs importing, with what it brings", async () => {
    setup(() => [newer, current]);

    expect(await screen.findByText(`COP release v${newer.number} available:`)).toBeInTheDocument();
    expect(notice()).toHaveTextContent(`3 new, 1 changed · ${newer.title}`);
  });

  it("stays hidden when every release is imported and up to date", async () => {
    const { client } = setup(() => [current]);

    await waitFor(() => expect(client.getQueryState(qk.copReleases(WS))?.status).toBe("success"));

    expect(notice()).toBeNull();
  });

  it("hides a dismissed release for the rest of the session", async () => {
    const { unmount } = setup(() => [newer]);
    await screen.findByText(`COP release v${newer.number} available:`);

    dismiss();
    expect(notice()).toBeNull();
    unmount();
    const again = setup(() => [newer]);

    await waitFor(() => expect(again.client.getQueryState(qk.copReleases(WS))?.status).toBe("success"));
    expect(notice()).toBeNull();
  });

  it("announces the next release that needs importing when the newest is dismissed", async () => {
    const older = { ...newer, id: "copr_older", number: newer.number - 1, title: "COP v0.5: subnets" };
    setup(() => [newer, older]);
    await screen.findByText(`COP release v${newer.number} available:`);

    dismiss();

    expect(screen.getByText(`COP release v${older.number} available:`)).toBeInTheDocument();
  });

  it("shows a dismissed release again once it has more to import", async () => {
    let releases = [newer];
    const { client } = setup(() => releases);
    await screen.findByText(`COP release v${newer.number} available:`);
    dismiss();
    releases = [{ ...newer, pending: { new: 4, changed: 1, same: 10 } }];

    await client.invalidateQueries();

    expect(await screen.findByText(`COP release v${newer.number} available:`)).toBeInTheDocument();
    expect(notice()).toHaveTextContent("4 new, 1 changed");
  });

  it("keeps the notice when the browser blocks storage", async () => {
    const blocked = () => {
      throw new DOMException("Storage is disabled", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    setup(() => [newer]);
    await screen.findByText(`COP release v${newer.number} available:`);

    dismiss();

    expect(notice()).not.toBeNull();
  });

  it("opens the release's import dialog and closes it again", async () => {
    const { api } = setup(() => [newer]);

    fireEvent.click(await screen.findByRole("button", { name: "Review and import" }));

    expect(await screen.findByRole("heading", { name: `COP release v${newer.number}` })).toBeInTheDocument();
    expect(api.called(`GET /workspaces/${WS}/cop/releases/${newer.id}/diff`)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
