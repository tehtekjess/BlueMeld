import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FindingsPreview, SuggestedEvent } from "@shared/types";
import { latestToast, mockApi, reply } from "../../../test/render";
import { recordedBoard, renderInBoard } from "../boardTestKit";
import { boardLoaded, giveLayout, inv as boardInv, mockBoard, openBoard } from "../page/pageTestKit";
import { FindingsDialog } from "./FindingsDialog";

const inv = recordedBoard.investigation;
const PREVIEW_URL = `/investigations/${inv.id}/findings/preview`;
const SAVE_URL = `/investigations/${inv.id}/findings`;
const CHECK_URL = `/investigations/${inv.id}/checks`;
const LINK = "https://falcon.example/investigate/events?q=198.51.100.140";
const LOG =
  "2026-10-01T10:00:00Z proxy src=WKS-OPS-11 dst=198.51.100.140 user=CORP\\r.lopez\n" +
  "2026-10-01T10:05:00Z proxy src=WKS-OPS-11 dst=198.51.100.140 user=CORP\\r.lopez\n";
const QUERY = "index=proxy dest=198.51.100.140";

const host = { type: "host", subtype: "hostname", value: "WKS-OPS-11" };
const ip = { type: "ip", subtype: "ipv4", value: "198.51.100.140" };
const user = { type: "user", subtype: "domain_account", value: "CORP\\r.lopez" };

function line(at: string, description: string): SuggestedEvent {
  return {
    occurred_at: at,
    precision: "second",
    kind: "connection",
    source: { type: "host", value: host.value },
    target: { type: "ip", value: ip.value },
    principal: user,
    description_analyst: description,
    observables: [host, ip, user],
    line_start: 0,
  };
}

// what POST /findings/preview reads in LOG: the user is common, so it starts unticked
const PREVIEW: FindingsPreview = {
  observables: [
    { ...host, on_board: false, known_system: true, common: false, ioc_candidate: false },
    { ...ip, on_board: true, known_system: false, common: false, ioc_candidate: true },
    { ...user, on_board: false, known_system: false, common: true, ioc_candidate: false },
  ],
  events: [line("2026-10-01T10:00:00Z", "first beacon"), line("2026-10-01T10:05:00Z", "second beacon")],
  evidence_type: "log",
  caption: "Log excerpt from CrowdStrike Falcon: 2 lines, 2026-10-01 10:00 to 10:05 UTC",
};
const SAVED = { card_id: "crd_1", query_card_id: "crd_0", evidence_id: "ev_1", observable_ids: ["o1"], event_ids: [] };

/** An event as the save sends it: no line_start, and only the ticked values. */
function sent(e: SuggestedEvent, principal: object | null, observables: object[]) {
  const { occurred_at, precision, kind, source, target, description_analyst } = e;
  return { occurred_at, precision, kind, source, target, principal, observables, description_analyst };
}

function renderDialog() {
  const props = { onClose: vi.fn(), onSaved: vi.fn() };
  renderInBoard(<FindingsDialog invId={inv.id} {...props} />);
  return props;
}

/** Fill the first step: the source, the search, and the paste. */
async function fill(source = "CrowdStrike Falcon") {
  await userEvent.selectOptions(screen.getByLabelText("Where did you find this?"), source);
  await userEvent.click(screen.getByLabelText("The search or command you ran (optional)"));
  await userEvent.paste(QUERY);
  await userEvent.click(screen.getByLabelText("What you found"));
  await userEvent.paste(LOG);
}

async function review() {
  await userEvent.click(screen.getByRole("button", { name: "Review" }));
  await screen.findByRole("region", { name: "Values to tag" });
}

function valueBox(value: string): HTMLElement {
  return within(screen.getByRole("region", { name: "Values to tag" })).getByRole("checkbox", {
    name: new RegExp(value.replace(/[\\.]/g, "\\$&")),
  });
}

function eventBox(description: string): HTMLElement {
  const row = within(screen.getByRole("region", { name: "Events to make" }))
    .getByText(description)
    .closest("li");
  return within(row as HTMLElement).getByRole("checkbox");
}

describe("Add findings", () => {
  it("waits for something to review before Review is enabled", () => {
    mockApi({});
    renderDialog();

    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
  });

  it("gives the paste a box several lines tall (regression: it was one line, styled as an input)", () => {
    mockApi({});
    renderDialog();

    const box = screen.getByLabelText("What you found");
    expect(box).toHaveClass("textarea");
    expect(box).not.toHaveClass("input");
    expect(Number(box.getAttribute("rows"))).toBeGreaterThanOrEqual(5);
  });

  it("reads the paste with where it was found, and shows the evidence, values and events to keep", async () => {
    const api = mockApi({ [`POST ${PREVIEW_URL}`]: PREVIEW });
    renderDialog();
    await fill();

    await review();

    expect(api.called(`POST ${PREVIEW_URL}`).map((c) => c.body)).toEqual([{ text: LOG, source: "CrowdStrike Falcon" }]);
    expect(screen.getByRole("region", { name: "Evidence" })).toHaveTextContent(PREVIEW.caption);
    expect(valueBox(host.value)).toBeChecked();
    expect(valueBox(user.value)).not.toBeChecked();
    expect(eventBox("first beacon")).toBeChecked();
    expect(eventBox("second beacon")).toBeChecked();
  });

  it("saves the source, the search, the paste and what is ticked, then closes", async () => {
    const api = mockApi({ [`POST ${PREVIEW_URL}`]: PREVIEW, [`POST ${SAVE_URL}`]: SAVED });
    const { onClose, onSaved } = renderDialog();
    await fill();
    await review();

    await userEvent.click(screen.getByRole("button", { name: "Save to board" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
    expect(api.called(`POST ${SAVE_URL}`).map((c) => c.body)).toEqual([
      {
        source: "CrowdStrike Falcon",
        query: QUERY,
        span_from: null,
        span_to: null,
        link: "",
        text: LOG,
        caption: PREVIEW.caption,
        observables: [
          { ...host, ioc: false },
          { ...ip, ioc: false },
        ],
        events: PREVIEW.events.map((e) => sent(e, null, [host, ip])),
      },
    ]);
    expect(latestToast()).toHaveTextContent("Findings saved as evidence");
  });

  it("leaves out an unticked value and event, and flags a value switched to IOC", async () => {
    const api = mockApi({ [`POST ${PREVIEW_URL}`]: PREVIEW, [`POST ${SAVE_URL}`]: SAVED });
    renderDialog();
    await fill();
    await review();

    await userEvent.click(valueBox(host.value));
    await userEvent.click(valueBox(user.value));
    await userEvent.click(screen.getByRole("switch", { name: `Flag ${ip.value} as an IOC` }));
    await userEvent.click(eventBox("second beacon"));
    await userEvent.click(screen.getByRole("button", { name: "Save to board" }));

    await waitFor(() => expect(api.called(`POST ${SAVE_URL}`)).toHaveLength(1));
    const body = api.called(`POST ${SAVE_URL}`)[0]?.body as { observables: unknown; events: unknown };
    expect(body.observables).toEqual([
      { ...ip, ioc: true },
      { ...user, ioc: false },
    ]);
    expect(body.events).toEqual([sent(PREVIEW.events[0]!, user, [ip, user])]);
  });

  it("keeps everything when the save fails, says why, and Back still holds the paste", async () => {
    mockApi({
      [`POST ${PREVIEW_URL}`]: PREVIEW,
      [`POST ${SAVE_URL}`]: reply(422, { detail: "Event 2: A range of addresses is a subnet, not a system" }),
    });
    const { onClose, onSaved } = renderDialog();
    await fill();
    await review();
    await userEvent.click(eventBox("first beacon"));

    await userEvent.click(screen.getByRole("button", { name: "Save to board" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nothing was saved: Event 2: A range of addresses is a subnet, not a system",
    );
    expect(eventBox("first beacon")).not.toBeChecked();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("What you found")).toHaveValue(LOG);
    expect(screen.getByLabelText("Where did you find this?")).toHaveValue("CrowdStrike Falcon");
  });

  it("keeps the paste when it can't be read, and says why", async () => {
    mockApi({ [`POST ${PREVIEW_URL}`]: reply(500, { detail: "Server error" }) });
    renderDialog();
    await fill();

    await userEvent.click(screen.getByRole("button", { name: "Review" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not read the findings: Server error");
    expect(screen.getByLabelText("What you found")).toHaveValue(LOG);
  });

  it("asks for the source's name when it is Other, and sends that name", async () => {
    const api = mockApi({ [`POST ${PREVIEW_URL}`]: PREVIEW });
    renderDialog();
    await fill("Other");
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();

    await userEvent.type(screen.getByLabelText("Name the source"), "Zeek");
    await review();

    expect(api.called(`POST ${PREVIEW_URL}`).map((c) => (c.body as { source: string }).source)).toEqual(["Zeek"]);
  });
});

/** Type the time span searched, in UTC. */
async function span(from: string, to: string) {
  await userEvent.type(screen.getByLabelText("Searched from, in UTC (optional)"), from);
  await userEvent.type(screen.getByLabelText("Searched to, in UTC (optional)"), to);
}

describe("Add findings: the search's time span and link", () => {
  it("asks for them only once there is a search to describe", async () => {
    mockApi({});
    renderDialog();
    expect(screen.queryByLabelText("Searched from, in UTC (optional)")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Link to the search (optional)")).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("The search or command you ran (optional)"), QUERY);

    expect(screen.getByLabelText("Searched from, in UTC (optional)")).toBeInTheDocument();
    expect(screen.getByLabelText("Link to the search (optional)")).toBeInTheDocument();
  });

  it("saves them with the query, in UTC", async () => {
    const api = mockApi({ [`POST ${PREVIEW_URL}`]: PREVIEW, [`POST ${SAVE_URL}`]: SAVED });
    renderDialog();
    await fill();
    await span("2026-10-01T09:00", "2026-10-01T11:30");
    await userEvent.type(screen.getByLabelText("Link to the search (optional)"), LINK);
    await review();

    await userEvent.click(screen.getByRole("button", { name: "Save to board" }));

    await waitFor(() => expect(api.called(`POST ${SAVE_URL}`)).toHaveLength(1));
    expect(api.called(`POST ${SAVE_URL}`)[0]?.body).toMatchObject({
      query: QUERY,
      span_from: "2026-10-01T09:00:00Z",
      span_to: "2026-10-01T11:30:00Z",
      link: LINK,
    });
  });

  it("won't review a span that ends before it starts, and says so", async () => {
    mockApi({});
    renderDialog();
    await fill();

    await span("2026-10-02T00:00", "2026-10-01T00:00");

    expect(screen.getByRole("alert")).toHaveTextContent("The time span ends before it starts.");
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
  });
});

describe("Add findings: I found nothing", () => {
  async function foundNothing() {
    await userEvent.click(screen.getByRole("checkbox", { name: "I found nothing" }));
  }

  it("asks what was looked for instead of the paste, and logs it as a check", async () => {
    const api = mockApi({ [`POST ${CHECK_URL}`]: {} });
    const { onClose, onSaved } = renderDialog();
    await foundNothing();
    expect(screen.queryByLabelText("What you found")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log the check" })).toBeDisabled();

    await userEvent.selectOptions(screen.getByLabelText("Where did you look?"), "Kibana / Elastic");
    await userEvent.type(screen.getByLabelText("The search or command you ran (optional)"), QUERY);
    await span("2026-10-01T00:00", "2026-10-02T00:00");
    await userEvent.type(screen.getByLabelText("What did you look for?"), "Other hosts calling 198.51.100.140");
    await userEvent.type(screen.getByLabelText("Data source (optional)"), "proxy logs");
    await userEvent.click(screen.getByRole("button", { name: "Log the check" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
    expect(api.called(`POST ${CHECK_URL}`).map((c) => c.body)).toEqual([
      {
        what: "Other hosts calling 198.51.100.140",
        platform: "Kibana / Elastic",
        query: QUERY,
        span_from: "2026-10-01T00:00:00Z",
        span_to: "2026-10-02T00:00:00Z",
        data_source: "proxy logs",
        outcome: "nothing_found",
        reason: null,
        reason_text: "",
      },
    ]);
    expect(api.called(`POST ${SAVE_URL}`)).toEqual([]);
    expect(latestToast()).toHaveTextContent("Logged as a check: nothing found");
  });

  it("offers the span without a query, but no link: a check keeps none", async () => {
    mockApi({});
    renderDialog();

    await foundNothing();

    expect(screen.getByLabelText("Searched from, in UTC (optional)")).toBeInTheDocument();
    expect(screen.queryByLabelText("Link to the search (optional)")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "check" })).toHaveClass("term");
  });

  it("keeps what was typed when the check is refused, and says why", async () => {
    mockApi({ [`POST ${CHECK_URL}`]: reply(422, { detail: "The time span searched can't end in the future" }) });
    const { onClose } = renderDialog();
    await foundNothing();
    await userEvent.type(screen.getByLabelText("What did you look for?"), "Beacons");

    await userEvent.click(screen.getByRole("button", { name: "Log the check" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nothing was logged: The time span searched can't end in the future",
    );
    expect(screen.getByLabelText("What did you look for?")).toHaveValue("Beacons");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Add findings on the board", () => {
  async function openTheBoard() {
    giveLayout();
    mockBoard({ cards: [] });
    openBoard();
    await boardLoaded(boardInv.title);
  }

  it("opens from the quick bar", async () => {
    await openTheBoard();
    const bar = screen.getByRole("navigation", { name: "Quick actions" });

    await userEvent.click(within(bar).getByRole("button", { name: "Add findings" }));

    expect(await screen.findByRole("dialog", { name: "Add findings" })).toBeInTheDocument();
  });

  it("opens from the composer, where it is the main action while the box is empty", async () => {
    await openTheBoard();
    const composer = document.querySelector<HTMLElement>(".composer")!;
    const button = within(composer).getByRole("button", { name: /Add findings/ });
    expect(button).toHaveClass("btn-primary");

    await userEvent.click(button);

    expect(await screen.findByRole("dialog", { name: "Add findings" })).toBeInTheDocument();
  });
});

describe("Add findings: what its words mean", () => {
  it("explains evidence where the paste goes, and IOC, observables and events in the review", async () => {
    mockApi({ [`POST ${PREVIEW_URL}`]: PREVIEW });
    renderDialog();
    await userEvent.click(screen.getByRole("button", { name: "evidence" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("A file or text kept exactly as it arrived");
    await fill();

    await review();

    const values = screen.getByRole("region", { name: "Values to tag" });
    await userEvent.click(within(values).getByRole("button", { name: "IOC" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("an IOC candidate that the Fusion cell confirms");
    expect(within(values).getByRole("button", { name: "observables" })).toHaveClass("term");
    expect(
      within(screen.getByRole("region", { name: "Events to make" })).getByRole("button", { name: "Events" }),
    ).toHaveClass("term");
  });
});
