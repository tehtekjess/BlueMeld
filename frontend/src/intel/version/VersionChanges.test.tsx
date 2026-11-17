import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { failOnce, nth, reply } from "../../test/render";
import previewSample from "../../test/fixtures/api/intel-replay-preview.json";
import versionSample from "../../test/fixtures/api/intel-version.json";
import type { TTPSnapshot, VersionDetail, VersionDraft } from "@shared/types";
import { fieldControl, findToast, lead, never } from "../intelTestKit";
import { inReview } from "../review/reviewTestKit";
import { draft, renderCheck, SAVE_ROUTE } from "./versionTestKit";

const management = lead.org.labels.management;
const event = nth(draft.events, 0);
const [sourceSystem, targetSystem] = [nth(draft.snapshot.systems, 0), nth(draft.snapshot.systems, 1)];
const emptyPreview = { ...previewSample, steps: [] };

/** The returned v1 of the report: its snapshot is the draft's with `over` changed. */
function previousVersion(over: Partial<TTPSnapshot> = {}, more: Partial<VersionDetail> = {}): VersionDetail {
  return {
    ...(versionSample as unknown as VersionDetail),
    ttp_report_id: inReview.id,
    state: "returned",
    tlp: "AMBER",
    return_feedback: null,
    snapshot: { ...draft.snapshot, ...over },
    ...more,
  };
}

/** The draft of v2, after `prev`. */
const secondDraft = (prev: VersionDetail): VersionDraft => ({ ...draft, tlp: "AMBER", next_number: 2, previous: prev });

async function openWithPrevious(prev: VersionDetail, routes: Record<string, unknown> = {}) {
  const api = renderCheck(secondDraft(prev), lead, { "GET /versions/:id": prev, ...routes });
  await screen.findByRole("heading", { name: "Version check" });
  return api;
}

const changes = () => screen.getByRole("heading", { name: /^Changes since v1/ }).closest("section")!;
const diffRow = (label: string) => within(changes()).getByRole("cell", { name: label }).closest("tr")!;

describe("Version check: changes since the previous version", () => {
  it("links to the previous version and names its state", async () => {
    const prev = previousVersion();
    await openWithPrevious(prev);

    expect(screen.getByRole("heading", { name: `Version check: v2 for ${management}` })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "v1" })).toHaveAttribute("href", `/versions/${prev.id}`);
    expect(screen.getByText("What changed since v1")).toBeInTheDocument();
  });

  it("says nothing has changed, and asks for a change note", async () => {
    await openWithPrevious(previousVersion());

    expect(await screen.findByText("Nothing has changed since v1")).toBeInTheDocument();
    expect(screen.getByText("Write the change note to explain why you are forwarding again.")).toBeInTheDocument();
  });

  it("compares each changed field with the previous version", async () => {
    const prev = previousVersion(
      {
        attack_id: "T1041",
        management_text: "",
        systems: [sourceSystem],
        events: [{ ...event, description_management: "Old words" }],
      },
      { tlp: "GREEN", return_feedback: "Name the second host." },
    );
    await openWithPrevious(prev);

    expect(await within(changes()).findByRole("columnheader", { name: "v1" })).toBeInTheDocument();
    expect(within(changes()).getByText(`${management} returned it: Name the second host.`)).toBeInTheDocument();
    expect(within(changes()).getByText("returned")).toBeInTheDocument();
    expect(diffRow("Technique")).toHaveTextContent(`T1041${draft.snapshot.attack_id!}`);
    expect(diffRow(`Text for ${management}`)).toHaveTextContent(`—${draft.management_text}`);
    expect(within(diffRow("TLP")).getByText("TLP:GREEN")).toBeInTheDocument();
    expect(within(diffRow("TLP")).getByText("TLP:AMBER")).toBeInTheDocument();
    expect(within(diffRow("Systems")).getByText(`+ ${targetSystem.label} (${targetSystem.role})`)).toBeInTheDocument();
    expect(diffRow("Event descriptions")).toHaveTextContent(`1 reworded${event.description_management!}`);
  });

  it("shows what this version removes", async () => {
    const retired = { ...sourceSystem, system_id: `${sourceSystem.system_id}_old`, label: "WKS-OLD" };
    await openWithPrevious(previousVersion({ systems: [...draft.snapshot.systems, retired] }));

    expect(within(diffRow("Systems")).getByText(`− WKS-OLD (${retired.role})`)).toBeInTheDocument();
  });

  it("compares the text being edited", async () => {
    await openWithPrevious(previousVersion());

    fireEvent.change(fieldControl(document.body, `Text for ${management}`), { target: { value: "Rewritten." } });

    expect(diffRow(`Text for ${management}`)).toHaveTextContent(`${draft.management_text}Rewritten.`);
  });

  it("names why the previous version was recalled", async () => {
    await openWithPrevious(previousVersion({}, { state: "recalled", recall_reason: "Wrong actor" }));

    expect(within(changes()).getByText("Recalled: Wrong actor")).toBeInTheDocument();
  });

  it("shows a spinner while the previous version loads", async () => {
    await openWithPrevious(previousVersion(), { "GET /versions/:id": never });

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^Changes since/ })).not.toBeInTheDocument();
  });

  it("shows no changes for the first version", async () => {
    const api = renderCheck(draft, lead);

    await screen.findByRole("heading", { name: "Version check" });

    expect(screen.queryByRole("heading", { name: /^Changes since/ })).not.toBeInTheDocument();
    expect(api.calls.map((c) => c.path)).not.toContainEqual(expect.stringMatching(/^\/versions\//));
  });

  it("says the previous version could not be loaded", async () => {
    await openWithPrevious(previousVersion(), { "GET /versions/:id": reply(500, { detail: "Server error" }) });

    const error = await screen.findByTestId("load-error");
    expect(changes()).toContainElement(error);
    expect(within(error).getByText("Could not load the previous version")).toBeInTheDocument();
    expect(within(error).getByText("Server error")).toBeInTheDocument();
    expect(screen.queryByText("Nothing has changed since v1")).not.toBeInTheDocument();
  });

  it("loads the previous version again on Try again", async () => {
    const prev = previousVersion();
    const api = await openWithPrevious(prev, { "GET /versions/:id": failOnce(prev) });
    const error = await screen.findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Nothing has changed since v1")).toBeInTheDocument();
    expect(api.called(`GET /versions/${prev.id}`)).toHaveLength(2);
  });
});

describe("Version check: replay preview", () => {
  const previewRoute = `GET /intel/ttp-reports/${inReview.id}/replay-preview`;
  const overlay = () => screen.getByRole("dialog", { name: `Replay: ${inReview.key} ${inReview.title}` });

  it("previews the replay as Management will see it", async () => {
    const api = renderCheck(draft, lead, { "GET /intel/ttp-reports/:id/replay-preview": emptyPreview });

    fireEvent.click(await screen.findByRole("button", { name: "Replay preview" }));

    expect(await within(overlay()).findByText("No events to replay yet.")).toBeInTheDocument();
    expect(api.called(previewRoute)).toHaveLength(1);
    expect(api.called(SAVE_ROUTE)).toEqual([]);
  });

  it("saves unsaved edits first, so the preview shows them", async () => {
    const api = renderCheck(draft, lead, {
      "GET /intel/ttp-reports/:id/replay-preview": emptyPreview,
      "PUT /intel/ttp-reports/:id/version-draft": { ...draft, change_note: "Initial report." },
    });
    fireEvent.change(await screen.findByPlaceholderText("What this version adds or corrects"), {
      target: { value: "Initial report." },
    });

    fireEvent.click(screen.getByRole("button", { name: "Replay preview" }));

    expect(await within(await screen.findByRole("dialog")).findByText("No events to replay yet.")).toBeInTheDocument();
    expect(api.called(SAVE_ROUTE)[0]?.body).toEqual({ change_note: "Initial report." });
    const order = api.calls.map((c) => `${c.method} ${c.path}`).filter((c) => c === SAVE_ROUTE || c === previewRoute);
    expect(order).toEqual([SAVE_ROUTE, previewRoute]);
  });

  it("says why it could not save first, and opens no preview", async () => {
    renderCheck(draft, lead, {
      "PUT /intel/ttp-reports/:id/version-draft": reply(409, { detail: "The report has moved on" }),
    });
    fireEvent.change(await screen.findByPlaceholderText("What this version adds or corrects"), {
      target: { value: "Initial report." },
    });

    fireEvent.click(screen.getByRole("button", { name: "Replay preview" }));

    expect(await findToast("The report has moved on")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes the preview", async () => {
    renderCheck(draft, lead, { "GET /intel/ttp-reports/:id/replay-preview": emptyPreview });
    fireEvent.click(await screen.findByRole("button", { name: "Replay preview" }));
    await within(overlay()).findByText("No events to replay yet.");

    fireEvent.click(within(overlay()).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
