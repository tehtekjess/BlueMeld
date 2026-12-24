import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import events from "../../test/fixtures/api/investigation-events.json";
import observables from "../../test/fixtures/api/investigation-observables.json";
import type { ObservableRef, TimelineEvent } from "../types";
import { fmtUtc } from "../format";
import { EventSummary } from "./EventSummary";

const recorded = events as unknown as TimelineEvent[];
/** An event between two systems (a delivery or a connection). */
const between = recorded.find((e) => e.source && e.target && e.kind === "delivery")!;
/** An event on one system, without a source (an execution). */
const onHost = recorded.find((e) => !e.source && e.target && e.kind === "execution")!;
const source = between.source!;
const target = between.target!;
const observable = (observables as unknown as ObservableRef[])[0]!;

const route = () => document.querySelector(".event-route");

describe("EventSummary", () => {
  it("shows the kind, the time in UTC and the route between two systems", () => {
    render(<EventSummary ev={between} />);

    expect(screen.getByText("Delivery")).toHaveClass("ekind-delivery");
    expect(screen.getByText(fmtUtc(between.occurred_at, between.precision))).toBeInTheDocument();
    expect(route()).toHaveTextContent(`${source.label}→${target.label}`);
  });

  it("keeps the route and who acted on the kind and time's line (regression: they took a line of their own)", () => {
    render(<EventSummary ev={onHost} />);

    expect(route()!.closest(".event-sum-top")).toHaveTextContent(
      `${fmtUtc(onHost.occurred_at, onHost.precision)}on${onHost.target!.label}as ${onHost.principal!.value}`,
    );
  });

  it("shows a kind it doesn't know by its code", () => {
    render(<EventSummary ev={{ ...between, kind: "exfil_dns" }} />);

    expect(screen.getByText("exfil_dns")).toBeInTheDocument();
  });

  it("names a credential theft, and says where it happened", () => {
    render(<EventSummary ev={{ ...onHost, kind: "credential" }} />);

    expect(screen.getByText("Credential access")).toBeInTheDocument();
    expect(route()).toHaveTextContent(new RegExp(`^on${onHost.target!.label}`));
  });

  it("says where a host-local event happened", () => {
    render(<EventSummary ev={onHost} />);

    expect(route()).toHaveTextContent(new RegExp(`^on${onHost.target!.label}`));
  });

  it("shows who acted", () => {
    render(<EventSummary ev={onHost} />);

    expect(screen.getByText(`as ${onHost.principal!.value}`)).toBeInTheDocument();
  });

  it.each([
    ["an unknown origin", { source: null }, "Unknown origin"],
    ["an unknown destination", { target: null }, "Unknown destination"],
  ])("marks %s", (_case, over, title) => {
    render(<EventSummary ev={{ ...between, ...over }} />);

    expect(screen.getByTitle(title)).toHaveTextContent("?");
  });

  it("shows a route from an unknown origin for a host-local event with a source but no target", () => {
    render(<EventSummary ev={{ ...onHost, source: target, target: null }} />);

    expect(route()).toHaveTextContent(`${target.label}→?`);
  });

  it("shows no route for an event without systems", () => {
    render(<EventSummary ev={{ ...between, source: null, target: null }} />);

    expect(route()).toBeNull();
  });

  it("opens a system from its pill", () => {
    const onSystem = vi.fn();
    render(<EventSummary ev={between} onSystem={onSystem} />);

    fireEvent.click(screen.getByRole("button", { name: target.label }));

    expect(onSystem).toHaveBeenCalledWith(target.system_id);
  });

  it("shows plain system pills when systems can't be opened", () => {
    render(<EventSummary ev={between} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["vetted", true, "vetted", "Cited by a report Management has"],
    ["working", false, "working", "Working: not yet in a released report"],
  ])("marks a %s event", (_case, vetted, text, title) => {
    render(<EventSummary ev={{ ...between, vetted }} />);

    expect(screen.getByTitle(title)).toHaveTextContent(text);
  });

  it("says nothing about vetting when the view doesn't know", () => {
    render(<EventSummary ev={{ ...between, vetted: undefined }} />);

    expect(screen.queryByText(/vetted|working/)).not.toBeInTheDocument();
  });

  it("marks an event cited by a report under review", () => {
    const frozen = recorded.find((e) => e.frozen_by)!;

    render(<EventSummary ev={frozen} />);

    expect(screen.getByText("in review")).toBeInTheDocument();
  });

  it("shows the team's description and the one for Management", () => {
    render(<EventSummary ev={between} />);

    expect(document.querySelector(".event-desc")).toHaveTextContent(between.description_analyst);
    expect(document.querySelector(".event-mgmt")).toHaveTextContent(between.description_management!);
  });

  it("leads with the Management description for Management, once", () => {
    render(<EventSummary ev={between} audience="management" />);

    expect(document.querySelector(".event-desc")).toHaveTextContent(between.description_management!);
    expect(document.querySelector(".event-mgmt")).toBeNull();
  });

  it("falls back to the team's description when Management has none", () => {
    render(<EventSummary ev={{ ...between, description_management: "" }} audience="management" />);

    expect(document.querySelector(".event-desc")).toHaveTextContent(between.description_analyst);
  });

  it("shows no description when there is none", () => {
    render(<EventSummary ev={{ ...between, description_analyst: "", description_management: "" }} />);

    expect(document.querySelector(".event-desc")).toBeNull();
    expect(document.querySelector(".event-mgmt")).toBeNull();
  });

  it("lists the event's observables", () => {
    render(<EventSummary ev={{ ...between, observables: [observable] }} />);

    expect(screen.getByText(observable.value)).toBeInTheDocument();
  });

  it("leaves the observables to the card that lists them below it", () => {
    render(<EventSummary ev={{ ...between, observables: [observable] }} valuesBelow />);

    expect(document.querySelector(".event-desc")).toBeInTheDocument();
    expect(screen.queryByText(observable.value)).not.toBeInTheDocument();
  });

  it("shows only the main description when compact", () => {
    render(<EventSummary ev={{ ...between, observables: [observable] }} compact />);

    expect(document.querySelector(".event-sum")).toHaveClass("compact");
    expect(document.querySelector(".event-mgmt")).toBeNull();
    expect(screen.queryByText(observable.value)).not.toBeInTheDocument();
  });
});
