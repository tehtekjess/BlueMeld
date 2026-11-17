import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, mockApi, reply } from "../../../test/render";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import { boardLoaded, giveLayout, inv as boardInv, mockBoard, openBoard } from "../page/pageTestKit";
import { CheckDialog } from "./CheckDialog";

const inv = recordedBoard.investigation;
const CHECK_URL = `/investigations/${inv.id}/checks`;
const WHAT = "Looked for upd.exe on the other HR workstations";

function renderDialog() {
  const props = { onClose: vi.fn(), onSaved: vi.fn() };
  renderInBoard(<CheckDialog invId={inv.id} {...props} />);
  return props;
}

function logButton(): HTMLElement {
  return screen.getByRole("button", { name: "Log check" });
}

function sent(api: ReturnType<typeof mockApi>): unknown[] {
  return api.called(`POST ${CHECK_URL}`).map((c) => c.body);
}

describe("Log a check", () => {
  it("logs a search that found nothing, with its platform, data source, query and span in UTC", async () => {
    const api = mockApi({ [`POST ${CHECK_URL}`]: {} });
    const { onClose, onSaved } = renderDialog();
    expect(logButton()).toBeDisabled();

    await userEvent.type(screen.getByLabelText("What did you check?"), WHAT);
    await userEvent.selectOptions(screen.getByLabelText("Where did you look?"), "CrowdStrike Falcon");
    await userEvent.type(screen.getByLabelText("Data source (optional)"), "EDR telemetry");
    await userEvent.type(screen.getByLabelText("The search or command you ran (optional)"), "upd.exe");
    await userEvent.type(screen.getByLabelText("Searched from, in UTC (optional)"), "2026-09-16T00:00");
    await userEvent.type(screen.getByLabelText("Searched to, in UTC (optional)"), "2026-09-23T12:00");
    await userEvent.click(logButton());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
    expect(sent(api)).toEqual([
      {
        what: WHAT,
        platform: "CrowdStrike Falcon",
        query: "upd.exe",
        span_from: "2026-09-16T00:00:00Z",
        span_to: "2026-09-23T12:00:00Z",
        data_source: "EDR telemetry",
        outcome: "nothing_found",
        reason: null,
        reason_text: "",
      },
    ]);
    expect(latestToast()).toHaveTextContent("Check logged on the board");
  });

  it("logs a check that couldn't be run, with its reason and, if given, words for it", async () => {
    const api = mockApi({ [`POST ${CHECK_URL}`]: {} });
    renderDialog();
    await userEvent.type(screen.getByLabelText("What did you check?"), WHAT);

    await userEvent.click(screen.getByRole("tab", { name: "Couldn't check" }));
    await userEvent.selectOptions(screen.getByLabelText("Why couldn't you check?"), "No telemetry");
    expect(logButton()).toBeEnabled();
    await userEvent.type(screen.getByLabelText("What stopped you? (optional)"), "No sensor on HR-02");
    await userEvent.click(logButton());

    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0]).toMatchObject({
      outcome: "could_not_check",
      reason: "no_telemetry",
      reason_text: "No sensor on HR-02",
    });
  });

  it("offers the search sources, and asks another platform's name", async () => {
    const api = mockApi({ [`POST ${CHECK_URL}`]: {} });
    renderDialog();
    await userEvent.type(screen.getByLabelText("What did you check?"), WHAT);
    const where = screen.getByLabelText("Where did you look?");
    expect(
      within(where)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Splunk", "CrowdStrike Falcon", "Kibana / Elastic", "Host analysis", "Email", "Other"]);

    await userEvent.selectOptions(where, "Other");
    expect(logButton()).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Name the source"), "Zeek");
    await userEvent.click(logButton());

    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0]).toMatchObject({ platform: "Zeek" });
  });

  it("asks what stopped a check for another reason before it logs it", async () => {
    const api = mockApi({ [`POST ${CHECK_URL}`]: {} });
    renderDialog();
    await userEvent.type(screen.getByLabelText("What did you check?"), WHAT);
    await userEvent.click(screen.getByRole("tab", { name: "Couldn't check" }));
    await userEvent.selectOptions(screen.getByLabelText("Why couldn't you check?"), "Other");
    expect(screen.queryByLabelText("What stopped you? (optional)")).not.toBeInTheDocument();
    expect(logButton()).toBeDisabled();

    await userEvent.type(screen.getByLabelText("What stopped you?"), "The index was rolled over");
    await userEvent.click(logButton());

    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0]).toMatchObject({ reason: "other", reason_text: "The index was rolled over" });
  });

  it("sends no reason once the outcome is back to nothing found", async () => {
    const api = mockApi({ [`POST ${CHECK_URL}`]: {} });
    renderDialog();
    await userEvent.type(screen.getByLabelText("What did you check?"), WHAT);
    await userEvent.click(screen.getByRole("tab", { name: "Couldn't check" }));
    await userEvent.selectOptions(screen.getByLabelText("Why couldn't you check?"), "No access");

    await userEvent.click(screen.getByRole("tab", { name: "Nothing found" }));
    await userEvent.click(logButton());

    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0]).toMatchObject({ outcome: "nothing_found", reason: null, reason_text: "" });
  });

  it("won't log a span that ends before it starts, and says so", async () => {
    mockApi({});
    renderDialog();
    await userEvent.type(screen.getByLabelText("What did you check?"), WHAT);

    await userEvent.type(screen.getByLabelText("Searched from, in UTC (optional)"), "2026-09-23T12:00");
    await userEvent.type(screen.getByLabelText("Searched to, in UTC (optional)"), "2026-09-23T11:59");

    expect(screen.getByRole("alert")).toHaveTextContent("The time span ends before it starts.");
    expect(logButton()).toBeDisabled();
  });

  it("stays open with what was typed when the check is refused, and says why", async () => {
    mockApi({ [`POST ${CHECK_URL}`]: reply(409, { detail: "The board is closed" }) });
    const { onClose } = renderDialog();
    await userEvent.type(screen.getByLabelText("What did you check?"), WHAT);

    await userEvent.click(logButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was logged: The board is closed");
    expect(screen.getByLabelText("What did you check?")).toHaveValue(WHAT);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Log a check on the board", () => {
  async function openTheBoard() {
    giveLayout();
    mockBoard({ cards: [] });
    openBoard();
    await boardLoaded(boardInv.title);
  }

  it("opens from the composer", async () => {
    await openTheBoard();
    const composer = document.querySelector<HTMLElement>(".composer")!;

    await userEvent.click(within(composer).getByRole("button", { name: /Log a check/ }));

    expect(await screen.findByRole("dialog", { name: "Log a check" })).toBeInTheDocument();
  });

  it("opens from the Summary tab's checks", async () => {
    await openTheBoard();
    const checks = screen.getByText("Checks").closest("section")!;

    await userEvent.click(within(checks).getByRole("button", { name: /Log a check/ }));

    expect(await screen.findByRole("dialog", { name: "Log a check" })).toBeInTheDocument();
  });
});
