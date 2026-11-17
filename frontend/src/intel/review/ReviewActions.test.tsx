import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { reply } from "../../test/render";
import replaySample from "../../test/fixtures/api/ttp-report-replay.json";
import versions from "../../test/fixtures/api/ttp-report-versions.json";
import type { TTPReport } from "@shared/types";
import { analyst, findToast, lead } from "../intelTestKit";
import { inReview, renderReview, withManagement } from "./reviewTestKit";

const submitted: TTPReport = { ...inReview, raw_status: "submitted", status: "submitted" };
const held: TTPReport = { ...inReview, held: true };
const post = (action: string, t: TTPReport = inReview) => `POST /intel/ttp-reports/${t.id}/${action}`;
const header = () => screen.getByRole("banner");
const dialog = () => screen.getByRole("dialog");

async function openDialog(button: string) {
  fireEvent.click(await within(await screen.findByRole("banner")).findByRole("button", { name: button }));
  return dialog();
}

describe("TTP review header", () => {
  it("shows where the report comes from and who submitted it", async () => {
    renderReview();

    const head = await screen.findByRole("banner");
    expect(within(head).getByText(inReview.title)).toBeInTheDocument();
    expect(within(head).getByText(inReview.status_label.label)).toBeInTheDocument();
    expect(within(head).getByText("Blue team 1")).toBeInTheDocument();
    const origin = inReview.investigations[0]!;
    expect(within(head).getByRole("link", { name: `#${origin.number} ${origin.title}` })).toHaveAttribute(
      "href",
      `/b/${inReview.investigation_id}`,
    );
    expect(within(head).getByText(`· by ${inReview.created_by_name}`)).toBeInTheDocument();
  });

  it("links to the origin investigation even when the report no longer lists it", async () => {
    renderReview({ ...inReview, investigations: [], submitted_at: null, created_by_name: "" });

    const link = await within(await screen.findByRole("banner")).findByRole("link", { name: /Origin investigation/ });
    expect(link).toHaveAttribute("href", `/b/${inReview.investigation_id}`);
    expect(within(header()).queryByText(/submitted/)).not.toBeInTheDocument();
  });

  it.each([
    ["with Management", "with_management"],
    ["accepted", "accepted"],
    ["returned", "returned"],
    ["withdrawn", "withdrawn"],
  ] as const)("offers no Intel actions on a report %s", async (_label, status) => {
    renderReview({ ...withManagement, raw_status: status });

    await screen.findByRole("banner");
    expect(within(header()).getByRole("button", { name: "Replay" })).toBeInTheDocument();
    expect(within(header()).getAllByRole("button")).toHaveLength(2); // Back and Replay only
    expect(within(header()).queryByRole("link", { name: /Version check/ })).not.toBeInTheDocument();
  });

  it.each(["draft", "external_review", "with_management", "accepted", "returned", "withdrawn"] as const)(
    "offers no Return, Hold, Version check or Forward while the report is %s",
    async (status) => {
      renderReview({ ...inReview, raw_status: status, status }, lead);

      await screen.findByRole("banner");
      expect(within(header()).queryByRole("button", { name: "Return" })).not.toBeInTheDocument();
      expect(within(header()).queryByRole("button", { name: "Hold" })).not.toBeInTheDocument();
      expect(within(header()).queryByRole("button", { name: "Forward" })).not.toBeInTheDocument();
      expect(within(header()).queryByRole("link", { name: /Version check/ })).not.toBeInTheDocument();
    },
  );

  it.each(["submitted", "intel_review"] as const)(
    "offers the lead Return, Hold, Version check and Forward while the report is %s",
    async (status) => {
      renderReview({ ...inReview, raw_status: status, status }, lead);

      const head = await screen.findByRole("banner");
      expect(within(head).getByRole("button", { name: "Return" })).toBeInTheDocument();
      expect(within(head).getByRole("button", { name: "Hold" })).toBeInTheDocument();
      expect(within(head).getByRole("button", { name: "Forward" })).toBeInTheDocument();
      expect(within(head).getByRole("link", { name: /Version check/ })).toBeInTheDocument();
    },
  );

  it("offers the version check to the lead only", async () => {
    renderReview(inReview, analyst);
    await screen.findByRole("banner");

    expect(within(header()).queryByRole("link", { name: /Version check/ })).not.toBeInTheDocument();
    expect(within(header()).getByRole("button", { name: "Forward" })).toBeInTheDocument();
  });

  it("links the lead to the report's version check", async () => {
    renderReview();

    const link = await within(await screen.findByRole("banner")).findByRole("link", { name: /Version check/ });
    expect(link).toHaveAttribute("href", `/t/${inReview.id}/version`);
  });
});

describe("Claiming a report", () => {
  it("claims a submitted report and reloads it", async () => {
    const api = renderReview(submitted, lead, { "POST /intel/ttp-reports/:id/claim": {} });

    fireEvent.click(await within(await screen.findByRole("banner")).findByRole("button", { name: "Claim" }));

    expect(await findToast(`Claimed: the report is in ${lead.org.labels.intel_cell} review`)).toBeInTheDocument();
    expect(api.called(post("claim"))).toHaveLength(1);
    await expect.poll(() => api.called(`GET /ttp-reports/${inReview.id}`)).toHaveLength(2);
  });

  it("says why a claim was refused", async () => {
    renderReview(submitted, lead, {
      "POST /intel/ttp-reports/:id/claim": reply(409, { detail: "Already claimed by Ivy Chen" }),
    });

    fireEvent.click(await within(await screen.findByRole("banner")).findByRole("button", { name: "Claim" }));

    expect(await findToast("Already claimed by Ivy Chen")).toBeInTheDocument();
  });
});

describe("Returning a report", () => {
  it("returns it with the feedback and only the questions that were filled in", async () => {
    const api = renderReview(inReview, lead, { "POST /intel/ttp-reports/:id/return": {} });
    const d = await openDialog("Return");

    fireEvent.change(within(d).getByPlaceholderText("What needs more work, in a sentence or two"), {
      target: { value: "Attach the firewall export." },
    });
    fireEvent.change(within(d).getByPlaceholderText("Ask for the evidence you need…"), {
      target: { value: " Which rule matched? " },
    });
    fireEvent.click(within(d).getByRole("button", { name: "Add question" }));
    fireEvent.click(within(d).getByRole("button", { name: "Return with 1 question" }));

    expect(await findToast("Returned to the team")).toBeInTheDocument();
    expect(api.called(post("return"))[0]?.body).toEqual({
      feedback: "Attach the firewall export.",
      questions: ["Which rule matched?"],
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("can return with questions alone, and counts them", async () => {
    const api = renderReview(inReview, lead, { "POST /intel/ttp-reports/:id/return": {} });
    const d = await openDialog("Return");

    fireEvent.change(within(d).getByPlaceholderText("Ask for the evidence you need…"), { target: { value: "Port?" } });
    fireEvent.click(within(d).getByRole("button", { name: "Add question" }));
    fireEvent.change(within(d).getAllByPlaceholderText("Ask for the evidence you need…")[1]!, {
      target: { value: "Protocol?" },
    });
    fireEvent.click(within(d).getByRole("button", { name: "Return with 2 questions" }));

    await expect.poll(() => api.called(post("return"))).toHaveLength(1);
    expect(api.called(post("return"))[0]?.body).toEqual({ feedback: "", questions: ["Port?", "Protocol?"] });
  });

  it("keeps Return disabled until there is feedback or a question", async () => {
    renderReview();
    const d = await openDialog("Return");

    fireEvent.change(within(d).getByPlaceholderText("What needs more work, in a sentence or two"), {
      target: { value: "   " },
    });

    expect(within(d).getByRole("heading", { name: `Return ${inReview.key} to the team` })).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Return with 0 questions" })).toBeDisabled();
  });

  it("removes a question", async () => {
    renderReview();
    const d = await openDialog("Return");
    fireEvent.change(within(d).getByPlaceholderText("Ask for the evidence you need…"), { target: { value: "First" } });
    fireEvent.click(within(d).getByRole("button", { name: "Add question" }));
    fireEvent.change(within(d).getAllByPlaceholderText("Ask for the evidence you need…")[1]!, {
      target: { value: "Second" },
    });

    fireEvent.click(within(d).getAllByRole("button", { name: "Remove question" })[0]!);

    expect(within(d).getAllByPlaceholderText("Ask for the evidence you need…")).toHaveLength(1);
    expect(within(d).getByPlaceholderText("Ask for the evidence you need…")).toHaveValue("Second");
    expect(within(d).getByRole("button", { name: "Return with 1 question" })).toBeEnabled();
  });

  it("keeps the dialog open and says why when the return fails", async () => {
    const api = renderReview(inReview, lead, {
      "POST /intel/ttp-reports/:id/return": reply(409, { detail: "The report is no longer under review" }),
    });
    const d = await openDialog("Return");
    fireEvent.change(within(d).getByPlaceholderText("What needs more work, in a sentence or two"), {
      target: { value: "More logs" },
    });

    fireEvent.click(within(d).getByRole("button", { name: "Return with 0 questions" }));

    expect(await findToast("The report is no longer under review")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(api.called(post("return"))).toHaveLength(1);
  });
});

describe("Holding a report", () => {
  it("holds it with an internal note, saying the team's board shows the hold but not the note", async () => {
    const api = renderReview(inReview, lead, { "POST /intel/ttp-reports/:id/hold": {} });
    const d = await openDialog("Hold");
    expect(
      within(d).getByText(/A card on the team's board says it is on hold; your note stays internal/),
    ).toHaveTextContent(`The report stays with the ${lead.org.labels.intel_cell}, flagged as held`);

    fireEvent.change(within(d).getByRole("textbox"), { target: { value: "Waiting on BLUE1-T5" } });
    fireEvent.click(within(d).getByRole("button", { name: "Hold" }));

    expect(await findToast("Report held")).toBeInTheDocument();
    expect(api.called(post("hold"))[0]?.body).toEqual({ held: true, note: "Waiting on BLUE1-T5" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a held report as held and releases the hold", async () => {
    const api = renderReview(held, lead, { "POST /intel/ttp-reports/:id/hold": {} });
    expect(await within(await screen.findByRole("banner")).findByText("held")).toHaveClass("badge-warn");
    const d = await openDialog("Release hold");
    expect(within(d).getByRole("heading", { name: "Release the hold" })).toBeInTheDocument();
    expect(within(d).getByText("The report returns to the waiting queue.")).toBeInTheDocument();

    fireEvent.click(within(d).getByRole("button", { name: "Release" }));

    expect(await findToast("Hold released")).toBeInTheDocument();
    expect(api.called(post("hold"))[0]?.body).toEqual({ held: false, note: "" });
  });

  it("keeps the dialog open and says why when the hold fails", async () => {
    renderReview(inReview, lead, {
      "POST /intel/ttp-reports/:id/hold": reply(422, { detail: [{ msg: "The note is too long" }] }),
    });
    const d = await openDialog("Hold");

    fireEvent.click(within(d).getByRole("button", { name: "Hold" }));

    expect(await findToast("The note is too long")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("Forwarding a report", () => {
  const version = versions[0]!;
  const openItems = reply(409, { detail: { message: "The version check has open items", gaps: [{ code: "v_tlp" }] } });

  it("forwards into Management as a new version", async () => {
    const api = renderReview(inReview, lead, { "POST /intel/ttp-reports/:id/forward": { version } });
    const d = await openDialog("Forward");
    expect(within(d).getByRole("heading", { name: `Forward ${inReview.key}` })).toBeInTheDocument();

    fireEvent.click(within(d).getByRole("button", { name: "Forward now" }));

    expect(await findToast(`Forwarded to ${lead.org.labels.management} as v${version.number}`)).toBeInTheDocument();
    expect(api.called(post("forward"))).toHaveLength(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says it went to the next stage when the forward makes no version", async () => {
    renderReview(inReview, analyst, { "POST /intel/ttp-reports/:id/forward": { version: null } });
    const d = await openDialog("Forward");

    fireEvent.click(within(d).getByRole("button", { name: "Forward now" }));

    expect(await findToast("Forwarded to the next stage")).toBeInTheDocument();
  });

  it("sends the lead to the version check when it has open items", async () => {
    renderReview(inReview, lead, { "POST /intel/ttp-reports/:id/forward": openItems });
    const d = await openDialog("Forward");

    fireEvent.click(within(d).getByRole("button", { name: "Forward now" }));

    expect(await findToast("The version check has open items; fix them on the version check page")).toBeInTheDocument();
    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
  });

  it("closes the dialog but leaves an analyst on the report when the version check has open items", async () => {
    renderReview(inReview, analyst, { "POST /intel/ttp-reports/:id/forward": openItems });
    const d = await openDialog("Forward");

    fireEvent.click(within(d).getByRole("button", { name: "Forward now" }));

    expect(await findToast(/The version check has open items/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByTestId("navigated-away")).not.toBeInTheDocument();
    expect(screen.getByRole("banner")).toBeInTheDocument();
  });

  it("tells an analyst to ask the lead when a forward into Management is refused", async () => {
    renderReview(inReview, analyst, {
      "POST /intel/ttp-reports/:id/forward": reply(403, { detail: "Only the Intel lead forwards to Management" }),
    });
    const d = await openDialog("Forward");

    fireEvent.click(within(d).getByRole("button", { name: "Forward now" }));

    expect(
      await findToast(
        "Only the Intel lead forwards to Management. Ask the Intel cell lead to run the version check and forward.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the dialog open and shows any other failure", async () => {
    renderReview(inReview, lead, {
      "POST /intel/ttp-reports/:id/forward": reply(500, { detail: "Pipeline unavailable" }),
    });
    const d = await openDialog("Forward");

    fireEvent.click(within(d).getByRole("button", { name: "Forward now" }));

    expect(await findToast("Pipeline unavailable")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("lets the lead open the version check from the dialog", async () => {
    renderReview();
    const d = await openDialog("Forward");

    fireEvent.click(within(d).getByRole("button", { name: "Open the version check" }));

    expect(await screen.findByTestId("navigated-away")).toBeInTheDocument();
  });

  it("offers an analyst no version check in the dialog", async () => {
    renderReview(inReview, analyst);

    const d = await openDialog("Forward");

    expect(within(d).queryByRole("button", { name: "Open the version check" })).not.toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Forward now" })).toBeEnabled();
  });

  it("names the latest version, which the next forward follows", async () => {
    const recalled = { id: version.id, number: 1, state: "recalled", tlp: "AMBER", created_at: version.created_at };
    renderReview({ ...inReview, current_version: recalled } as unknown as TTPReport);

    const d = await openDialog("Forward");

    expect(
      within(d).getByText("Latest version: v1 (recalled). The next forward creates the next version."),
    ).toBeInTheDocument();
  });
});

describe("Replaying a report", () => {
  it("replays the report in context, and says when there is nothing to replay", async () => {
    const api = renderReview(inReview, lead, { "GET /ttp-reports/:id/replay": { ...replaySample, steps: [] } });

    fireEvent.click(await within(await screen.findByRole("banner")).findByRole("button", { name: "Replay" }));

    const overlay = screen.getByRole("dialog", { name: `Replay: ${inReview.key} ${inReview.title}` });
    expect(await within(overlay).findByText("No events to replay yet.")).toBeInTheDocument();
    expect(api.called(`GET /ttp-reports/${inReview.id}/replay`)).toHaveLength(1);
    fireEvent.click(within(overlay).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says why the replay could not be compiled", async () => {
    renderReview(inReview, lead, { "GET /ttp-reports/:id/replay": reply(500, { detail: "Replay compiler offline" }) });

    fireEvent.click(await within(await screen.findByRole("banner")).findByRole("button", { name: "Replay" }));

    expect(await screen.findByText("Replay compiler offline")).toBeInTheDocument();
  });
});

describe("Forwarding when the Intel cell is the last stage", () => {
  it("regression: says the report was accepted, not that it went to Management", async () => {
    const version = { ...versions[0]!, state: "accepted" };
    renderReview(inReview, analyst, {
      "POST /intel/ttp-reports/:id/forward": { ttp_report: { ...inReview, raw_status: "accepted" }, version },
    });
    const d = await openDialog("Forward");

    fireEvent.click(within(d).getByRole("button", { name: "Forward now" }));

    expect(await findToast(`Accepted as v${version.number}`)).toBeInTheDocument();
  });
});
