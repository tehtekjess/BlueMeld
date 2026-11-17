import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { failOnce, mockApi, renderPage, reply } from "../test/render";
import { SuggestDialog } from "./SuggestDialog";
import { me, recordedInvestigation as live, recordedVersion as version, toasts } from "./managementTestKit";
import type { ManagementInvestigation, VersionDetail } from "@shared/types";

const invId = live.investigation.id;
const reached = live.ttp_reports.filter((r) => r.version_id);
const onReport = version.snapshot.observables[0]!; // a detail already on the report
const offReport = live.observables.find((o) => !version.snapshot.observables.some((s) => s.observable_id === o.id))!;
const commentsRoute = `POST /management/investigations/${invId}/comments`;

/** The chosen report's version: the recorded one, under the id asked for. */
const versionById = (_: unknown, p: Record<string, string>): VersionDetail => ({ ...version, id: p.id! });

function open(
  props: { versionId?: string; observableId?: string } = { versionId: version.id },
  routes: Record<string, unknown> = {},
) {
  const onClose = vi.fn();
  const api = mockApi({
    "GET /management/investigations/:id": live,
    "GET /management/versions/:id": versionById,
    "POST /management/investigations/:id/comments": {},
    ...routes,
  });
  renderPage(<SuggestDialog invId={invId} onClose={onClose} {...props} />, { me });
  return { api, onClose };
}

const detailList = () => screen.findByLabelText(/^Detail (from the investigation|on the report)$/);

describe("Management suggestion to a report", () => {
  it("suggests adding a detail from the investigation to a chosen place on the report", async () => {
    const user = userEvent.setup({ delay: null });
    const { api, onClose } = open();
    expect(screen.getByRole("button", { name: "Send suggestion" })).toBeDisabled();
    await user.selectOptions(await detailList(), offReport.id);
    await user.selectOptions(screen.getByLabelText("Where it belongs (optional)"), "tool");
    await user.type(screen.getByLabelText("Why (optional)"), " The team missed it ");
    await user.click(screen.getByRole("button", { name: "Send suggestion" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.called(commentsRoute)[0]?.body).toEqual({
      body: "The team missed it",
      version_id: version.id,
      suggestion: { type: "tie_observable", observable_id: offReport.id, field_key: "tool" },
    });
    expect(within(toasts()).getByText("Suggestion sent; the team applies or declines it")).toBeInTheDocument();
  });

  it("offers the investigation's reports that reached Management, the given one chosen", async () => {
    open();
    const select = await screen.findByLabelText("Report");
    expect([...(select as HTMLSelectElement).options].map((o) => o.text)).toEqual(
      reached.map((r) => `${r.key} (${r.attack_id})`),
    );
    expect(select).toHaveValue(version.id);
  });

  it("marks the details already on the report and filters the long list", async () => {
    const user = userEvent.setup({ delay: null });
    open();
    const list = await detailList();
    const marked = within(list)
      .getAllByRole("option")
      .filter((o) => o.textContent.endsWith(`: ${onReport.value} (already on the report)`));
    expect(marked).toHaveLength(1);
    await user.type(screen.getByRole("textbox", { name: "Filter details" }), offReport.value);
    expect(
      within(list)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([expect.stringContaining(offReport.value)]);
    await user.clear(screen.getByRole("textbox", { name: "Filter details" }));
    await user.type(screen.getByRole("textbox", { name: "Filter details" }), "no such detail");
    expect(screen.getByText("No details match.")).toBeInTheDocument();
  });

  it("suggests removing a detail the report lists, without a place on the report", async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open();
    await user.click(await screen.findByRole("tab", { name: "Remove a detail from the report" }));
    const list = await screen.findByLabelText("Detail on the report");
    expect(within(list).getAllByRole("option")).toHaveLength(version.snapshot.observables.length);
    expect(screen.queryByLabelText("Where it belongs (optional)")).not.toBeInTheDocument();
    await user.selectOptions(list, onReport.observable_id);
    await user.click(screen.getByRole("button", { name: "Send suggestion" }));
    await waitFor(() => expect(api.called(commentsRoute)).toHaveLength(1));
    expect(api.called(commentsRoute)[0]?.body).toEqual({
      body: "",
      version_id: version.id,
      suggestion: { type: "untie_observable", observable_id: onReport.observable_id },
    });
  });

  it.each([
    { case: "keeps a chosen detail the report lists", detail: onReport.observable_id, kept: true },
    { case: "drops a chosen detail the report does not list", detail: offReport.id, kept: false },
  ])("on switching to removing, $case", async ({ detail, kept }) => {
    const user = userEvent.setup({ delay: null });
    open({ versionId: version.id, observableId: detail });
    await detailList();
    await user.click(screen.getByRole("tab", { name: "Remove a detail from the report" }));
    await screen.findByLabelText("Detail on the report");
    expect(screen.getByRole("button", { name: "Send suggestion" })).toHaveProperty("disabled", !kept);
  });

  it("keeps the dialog open and says why when the server refuses the suggestion", async () => {
    const user = userEvent.setup({ delay: null });
    const { onClose } = open(
      { versionId: version.id, observableId: offReport.id },
      { "POST /management/investigations/:id/comments": reply(422, { detail: "The report is not with the team" }) },
    );
    await detailList();
    await user.click(screen.getByRole("button", { name: "Send suggestion" }));
    expect(await within(toasts()).findByText("The report is not with the team")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("starts from the investigation's first report when none is given", async () => {
    const { api } = open({});
    expect(await screen.findByLabelText("Report")).toHaveValue(reached[0]!.version_id);
    await waitFor(() => expect(api.called(`GET /management/versions/${reached[0]!.version_id}`)).toHaveLength(1));
  });

  it("lists a given report that is not among the investigation's first", async () => {
    const other: VersionDetail = { ...version, id: `${version.id}_other`, key: "BLUE2-T1", number: 2 };
    open({ versionId: other.id }, { "GET /management/versions/:id": other });
    const select = await screen.findByLabelText("Report");
    await waitFor(() => expect(within(select).getAllByRole("option")[0]).toHaveTextContent("BLUE2-T1 (version 2)"));
    expect(select).toHaveValue(other.id);
  });

  it("chooses another report and reads its details", async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open();
    await user.selectOptions(await screen.findByLabelText("Report"), reached[0]!.version_id!);
    await waitFor(() => expect(api.called(`GET /management/versions/${reached[0]!.version_id}`)).toHaveLength(1));
    expect(screen.getByLabelText("Report")).toHaveValue(reached[0]!.version_id);
  });

  it("says when the report lists no details to remove", async () => {
    const user = userEvent.setup({ delay: null });
    open(
      { versionId: version.id },
      { "GET /management/versions/:id": { ...version, snapshot: { ...version.snapshot, observables: [] } } },
    );
    await user.click(await screen.findByRole("tab", { name: "Remove a detail from the report" }));
    expect(await screen.findByText("This report lists no details.")).toBeInTheDocument();
  });

  it("says there is nothing to suggest a change to before any report reached Management", async () => {
    const early: ManagementInvestigation = {
      ...live,
      ttp_reports: live.ttp_reports.map((r) => ({ ...r, version_id: null })),
    };
    open({}, { "GET /management/investigations/:id": early });
    expect(await screen.findByText(/No report from this investigation has reached you yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send suggestion" })).toBeDisabled();
  });

  it.each([
    { status: 404, detail: "Investigation not found" },
    { status: 403, detail: "Management only" },
  ])("says the investigation is not available when the server refuses it ($status)", async ({ status, detail }) => {
    open({}, { "GET /management/investigations/:id": reply(status, { detail }) });
    expect(await screen.findByText("This investigation is not available to you.")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("shows a load error, not 'not available', when the investigation fails to load for another reason", async () => {
    open({}, { "GET /management/investigations/:id": reply(500, { detail: "Server error" }) });

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load this investigation");
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByText("This investigation is not available to you.")).not.toBeInTheDocument();
  });

  it("loads the investigation again on Try again", async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open(undefined, { "GET /management/investigations/:id": failOnce(live) });
    const error = await screen.findByTestId("load-error");

    await user.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByLabelText("Report")).toHaveValue(version.id);
    expect(api.called(`GET /management/investigations/${invId}`)).toHaveLength(2);
  });

  it("shows a spinner while the investigation loads", () => {
    open();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});

describe("Management suggestion when the chosen report fails to load", () => {
  const failing = { "GET /management/versions/:id": reply(500, { detail: "Server error" }) };
  const markedOnReport = (name: string) => name.endsWith(`: ${onReport.value} (already on the report)`);

  it("shows the report's load error instead of saying it lists no details to remove", async () => {
    const user = userEvent.setup({ delay: null });
    open(undefined, failing);

    await user.click(await screen.findByRole("tab", { name: "Remove a detail from the report" }));

    const error = await screen.findByTestId("load-error");
    expect(error).toHaveTextContent("Could not load this report");
    expect(error).toHaveTextContent("Server error");
    expect(screen.queryByText("This report lists no details.")).not.toBeInTheDocument();
  });

  it("shows the report's load error in place of where an added detail belongs", async () => {
    open(undefined, failing);

    const error = await screen.findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load this report");
    expect(screen.queryByRole("option", { name: "Supporting detail" })).not.toBeInTheDocument();
    expect(await detailList()).toHaveAccessibleName("Detail from the investigation");
  });

  it("loads the report again on Try again, marking the details already on it", async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open(undefined, { "GET /management/versions/:id": failOnce(versionById) });
    const error = await screen.findByTestId("load-error");

    await user.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("option", { name: markedOnReport })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Supporting detail" })).toBeInTheDocument();
    expect(api.called(`GET /management/versions/${version.id}`)).toHaveLength(2);
  });
});
