import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { DEFAULT_LABELS, makeMe, mockApi, nth, renderPage, reply } from "../../test/render";
import recorded from "../../test/fixtures/api/workspace-cop-releases.json";
import diff from "../../test/fixtures/api/workspace-cop-diff.json";
import type { Me, WorkspaceRelease } from "@shared/types";
import { CopReleaseList } from "./CopReleaseList";

const WS = nth(makeMe().workspaces, 0).id;
const current = nth(recorded, 0) as WorkspaceRelease;
const release = (over: Partial<WorkspaceRelease> = {}): WorkspaceRelease => ({ ...current, ...over });

function setup(releases: unknown, me: Me = makeMe()) {
  const api = mockApi({
    "GET /workspaces/:ws/cop/releases": releases,
    "GET /workspaces/:ws/cop/releases/:rid/diff": diff,
  });
  renderPage(<CopReleaseList wsId={WS} />, { me });
  return api;
}

const rowOf = async (title: string) => (await screen.findByText(title)).closest("tr")!;

describe("COP release list", () => {
  it("shows a spinner while the releases load", () => {
    setup(() => new Promise(() => undefined));

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a failed load with a way to try again", async () => {
    let answer: unknown = reply(500, { detail: "COP store unavailable" });
    setup(() => answer);
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the COP releases");
    expect(screen.getByTestId("load-error")).toHaveTextContent("COP store unavailable");
    answer = recorded;

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(current.title)).toBeInTheDocument();
  });

  it.each<[string, string]>([
    ["Fusion cell", "When the Fusion cell releases the common operating picture"],
    ["", "When the Intel cell releases the common operating picture"],
  ])("says who releases the picture when there is none yet (label %j)", async (word, text) => {
    setup([], makeMe({ org: { labels: { ...DEFAULT_LABELS, intel_cell: word } } }));

    expect(await screen.findByText("No COP releases yet")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(text))).toBeInTheDocument();
  });

  it("describes a release: number, title, marking, note, contents, and layers", async () => {
    setup(recorded);

    const row = await rowOf(current.title);

    expect(within(row).getByText(`v${current.number}`)).toBeInTheDocument();
    expect(within(row).getByText(`TLP:${current.tlp}`)).toBeInTheDocument();
    expect(within(row).getByText(current.note)).toBeInTheDocument();
    expect(
      within(row).getByText(`${current.counts.systems} systems · ${current.counts.subnets} subnets`),
    ).toBeVisible();
    expect(within(row).getByRole("cell", { name: current.layers.join(", ") })).toBeInTheDocument();
  });

  it("counts a release's TTP lines and lists all its layers", async () => {
    setup([release({ counts: { ...current.counts, ttp_lines: 4 }, layers: ["baseline", "actor_ttps"], note: "" })]);

    const row = await rowOf(current.title);

    expect(within(row).getByText(/· 4 TTP lines$/)).toBeInTheDocument();
    expect(within(row).getByRole("cell", { name: "baseline, actor_ttps" })).toBeInTheDocument();
    expect(within(row).queryByText(current.note)).not.toBeInTheDocument();
  });

  it.each<[string, Partial<WorkspaceRelease>, RegExp, string]>([
    ["imported and up to date", {}, /^imported /, "Review"],
    ["never imported", { imported_at: null }, /^not imported$/, "Review and import"],
    [
      "imported, with more since",
      { pending: { new: 2, changed: 0, same: 13 } },
      /^imported .+2 new$/,
      "Review and import",
    ],
  ])("shows a release %s and what to do with it", async (_case, over, yourMap, action) => {
    setup([release(over)]);

    const row = await rowOf(current.title);

    expect(nth(within(row).getAllByRole("cell"), 3).textContent).toMatch(yourMap);
    expect(within(row).getByRole("button")).toHaveTextContent(action);
  });

  it("opens a release's import dialog and closes it again", async () => {
    const api = setup(recorded);

    fireEvent.click(await screen.findByRole("button", { name: "Review" }));

    expect(await screen.findByRole("heading", { name: `COP release v${current.number}` })).toBeInTheDocument();
    expect(api.called(`GET /workspaces/${WS}/cop/releases/${current.id}/diff`)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
