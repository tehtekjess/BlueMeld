import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { mockApi, nth, renderPage } from "../../../test/render";
import type { Card, Suggestion } from "@shared/types";
import { lead } from "../../intelTestKit";
import { cards, events, inv, ttps } from "../../boards/readerTestKit";
import { CardStream } from "./CardStream";
import { EventList } from "./EventList";

const report = ttps.find((t) => t.status === "intel_review")!;
const intelCard = cards.find((c) => c.kind === "intel")!;
const noteCard = cards.find((c) => c.kind === "note")!;
const reportNotice = cards.find((c) => c.kind === "system" && c.ttp_report_id === report.id)!;
const suggestion: Suggestion = {
  type: "tie_observable",
  observable_id: "obs_from_suggestion",
  value: "198.51.100.23",
  observable_type: "ip",
  field_key: "destination",
  ttp_report_id: report.id,
  status: "open",
};
/** A Management comment suggesting a change to the report: it carries the report in its meta only. */
const managementCard: Card = {
  ...noteCard,
  id: `${noteCard.id}_mgmt`,
  kind: "management",
  author_role: "management",
  author_name: "Mara Okafor",
  body: "Please tie the exfil destination.",
  chips: [],
  meta: { suggestion },
};
const anchoredIntel: Card = { ...intelCard, ttp_report_id: report.id };
const thread = cards.map((c) => (c.id === intelCard.id ? anchoredIntel : c)).concat(managementCard);

function stream(ui: ReactElement, list: unknown = thread) {
  const api = mockApi({
    "GET /investigations/:id/cards": list,
    "GET /investigations/:id/events": events,
    "GET /investigations/:id/ttp-reports": ttps,
  });
  renderPage(ui, { me: lead, path: "/" });
  return api;
}

describe("Intel card stream on one report", () => {
  it("narrows the stream to the report's thread, Management's suggestions about it included", async () => {
    stream(<CardStream invId={inv.id} onlyTtp={report.id} scrollable={false} />);

    expect(await screen.findByText(managementCard.body)).toBeInTheDocument();
    expect(screen.getByText(intelCard.author_name!)).toBeInTheDocument();
    expect(screen.getByText(reportNotice.body)).toBeInTheDocument();
    expect(screen.queryByText(noteCard.author_name!)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reply in thread" })).not.toBeInTheDocument();
  });

  it("says a report without cards has none yet", async () => {
    stream(<CardStream invId={inv.id} onlyTtp="ttp_without_cards" />);

    expect(await screen.findByText("No cards on this report yet")).toBeInTheDocument();
  });

  it("adds the caller's actions to each card", async () => {
    stream(
      <CardStream invId={inv.id} onlyTtp={report.id} cardActions={(c) => <button>Open {c.author_name}</button>} />,
    );

    expect(await screen.findByRole("button", { name: `Open ${intelCard.author_name}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Open ${managementCard.author_name}` })).toBeInTheDocument();
  });
});

describe("Intel event list", () => {
  const cited = events.slice(0, 2);

  it("lists the events it is given without loading the board's", async () => {
    const api = stream(<EventList invId={inv.id} events={cited} />);

    expect(await screen.findAllByRole("listitem")).toHaveLength(cited.length);
    expect(api.called(`GET /investigations/${inv.id}/events`)).toEqual([]);
  });

  it("keeps only the events named", async () => {
    stream(<EventList invId={inv.id} onlyIds={new Set([nth(events, 2).id])} />);

    expect(await screen.findAllByRole("listitem")).toHaveLength(1);
  });

  it("says there are no events when it is given none", async () => {
    stream(<EventList invId={inv.id} events={[]} />);

    expect(await screen.findByText("No events")).toBeInTheDocument();
  });
});
