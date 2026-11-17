import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { makeMe, mockApi, renderPage } from "../test/render";
import type { TeamBrief } from "@shared/types";
import { BriefsPage } from "./BriefsPage";

const brief: TeamBrief = {
  id: "abv_1",
  threat_actor: { id: "ta_gull", name: "HARBOR GULL", kind: "cluster", aliases: ["TA-9"] },
  number: 2,
  tlp: "AMBER",
  change_note: "Adds the WMI step",
  published_at: "2026-10-19T08:30:00Z",
  brief_text: "Phishing with ISO lures, then WMI to the file servers.",
  techniques: [{ id: "T1047", name: "Windows Management Instrumentation", tactics: ["execution"] }],
};

function open(briefs: TeamBrief[]) {
  mockApi({ "GET /actor-briefs": briefs });
  renderPage(<BriefsPage />, { me: makeMe(), path: "/w/:wsId/briefs", url: "/w/ws_1/briefs" });
}

describe("Actor briefs, as a team reads them", () => {
  it("shows each actor's latest brief, its TLP, the change and the techniques to hunt for", async () => {
    open([brief]);

    const card = within(await screen.findByRole("article", { name: "HARBOR GULL" }));

    expect(card.getByText(brief.brief_text)).toBeInTheDocument();
    expect(card.getByText("Brief v2")).toBeInTheDocument();
    expect(card.getByText("TLP:AMBER")).toBeInTheDocument();
    expect(card.getByText(/Adds the WMI step/)).toBeInTheDocument();
    expect(card.getByText("also TA-9")).toBeInTheDocument();
    expect(card.getByRole("link", { name: "T1047 Windows Management Instrumentation" })).toHaveAttribute(
      "href",
      "/w/ws_1/attack/T1047",
    );
  });

  it("says when the Intel cell has published no brief the reader can read", async () => {
    open([]);

    expect(await screen.findByText("No briefs yet")).toBeInTheDocument();
    expect(screen.getByText(/hasn't published a brief you can read/)).toBeInTheDocument();
  });
});
