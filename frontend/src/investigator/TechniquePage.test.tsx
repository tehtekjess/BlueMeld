import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { failOnce, mockApi, nth, renderPage, reply } from "../test/render";
import technique from "../test/fixtures/api/technique.json";
import techniques from "../test/fixtures/api/techniques.json";
import resolved from "../test/fixtures/api/intel-ttp-template-resolved.json";
import wsReports from "../test/fixtures/api/workspace-ttp-reports.json";
import type { TechniqueDetail } from "./attack";
import { TechniquePage } from "./TechniquePage";

// The recorded technique is a sub-technique (T1566.001) with one board of its own; its parent comes
// from the matrix, with the recorded one as its only sub-technique.
const sub = technique as TechniqueDetail;
const parentRow = techniques.find((t) => t.attack_id === sub.parent_id)!;
const parent: TechniqueDetail = {
  ...parentRow,
  description: "Adversaries may send phishing messages to gain access to victim systems.",
  detection: "Network intrusion detection systems and email gateways can detect phishing.",
  url: null,
  subtechniques: [{ attack_id: sub.attack_id, name: sub.name }],
  own_investigations: [],
};
const reportsOn = (prefix: string) => wsReports.filter((r) => r.attack_id.startsWith(prefix));
const report = nth(reportsOn(sub.attack_id), 0);
const board = nth(sub.own_investigations, 0);
const never = () => new Promise(() => undefined);

function setup(detail: unknown = sub, routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /techniques/:id": detail,
    "GET /ttp-templates/resolve": resolved,
    "GET /workspaces/:ws/ttp-reports": reportsOn(sub.attack_id),
    ...routes,
  });
  renderPage(<TechniquePage />, { path: "/w/:wsId/attack/:techId", url: `/w/ws_1/attack/${sub.attack_id}` });
  return api;
}

const reportsPanel = async () => (await screen.findByText("Your team's TTP reports on it")).parentElement!;
const templatePanel = async () => (await screen.findByText("What a report on this technique needs")).parentElement!;

describe("technique page", () => {
  it("shows a spinner while the technique loads", () => {
    setup(never);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a failed load with a way to try again", async () => {
    const api = setup(reply(500, { detail: "Database is down" }));

    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the technique");
    expect(screen.getByTestId("load-error")).toHaveTextContent("Database is down");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called(`GET /techniques/${sub.attack_id}`)).toHaveLength(2));
  });

  it("says a technique that doesn't exist was not found, not that loading failed", async () => {
    setup(reply(404, { detail: "Not found" }));

    expect(await screen.findByText("Technique not found")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("asks for the technique with the workspace's counts", async () => {
    const api = setup();

    await screen.findByRole("heading", { name: sub.name });
    expect(nth(api.called(`GET /techniques/${sub.attack_id}`), 0).query.get("workspace_id")).toBe("ws_1");
    expect(nth(api.called("GET /ttp-templates/resolve"), 0).query.get("attack_id")).toBe(sub.attack_id);
  });

  it("heads the page with the ID, name, tactics and MITRE's page", async () => {
    setup();

    expect(await screen.findByRole("heading", { name: sub.name })).toBeInTheDocument();
    expect(screen.getByText(sub.attack_id, { selector: ".mono" })).toBeInTheDocument();
    expect(screen.getByText("Initial access")).toBeInTheDocument();
    const mitre = screen.getByRole("link", { name: "MITRE" });
    expect(mitre).toHaveAttribute("href", sub.url);
    expect(mitre).toHaveAttribute("target", "_blank");
  });

  it("has no MITRE link when the technique has no URL", async () => {
    setup(parent);

    await screen.findByRole("heading", { name: parent.name });
    expect(screen.queryByRole("link", { name: "MITRE" })).not.toBeInTheDocument();
  });

  it("links back to the matrix", async () => {
    setup();

    expect(await screen.findByRole("link", { name: "Matrix" })).toHaveAttribute("href", "/w/ws_1/attack");
  });

  it("links each of the team's reports to its drawer on the board", async () => {
    setup();

    const link = await within(await reportsPanel()).findByRole("link", { name: new RegExp(report.title) });
    expect(link).toHaveAttribute("href", `/w/ws_1/i/${report.investigation_id}?ttp=${report.id}`);
    expect(link).toHaveTextContent(report.key);
    expect(link).toHaveTextContent(report.status_label.label);
    expect(link).toHaveTextContent(report.threat_actor.name);
  });

  it("names the sub-technique a report on a parent technique is about", async () => {
    setup(parent, { "GET /workspaces/:ws/ttp-reports": reportsOn(parent.attack_id) });

    const link = await within(await reportsPanel()).findByRole("link", { name: new RegExp(report.title) });
    expect(within(link).getByText(report.attack_id)).toBeInTheDocument();
  });

  it("doesn't repeat the technique's own ID on a report about it", async () => {
    setup();

    const link = await within(await reportsPanel()).findByRole("link", { name: new RegExp(report.title) });
    expect(within(link).queryByText(report.attack_id)).not.toBeInTheDocument();
  });

  it("shows a report without an actor, completeness or status", async () => {
    const bare = { ...report, threat_actor: null, completeness: null, status_label: null };
    setup(sub, { "GET /workspaces/:ws/ttp-reports": [bare] });

    const link = await within(await reportsPanel()).findByRole("link", { name: new RegExp(report.title) });
    expect(link).not.toHaveTextContent(report.threat_actor.name);
    expect(link).not.toHaveTextContent(report.status_label.label);
  });

  it("says how to start a report when the team has none on it", async () => {
    setup(sub, { "GET /workspaces/:ws/ttp-reports": [] });

    expect(await screen.findByText("None yet. A TTP report starts from an investigation board.")).toBeInTheDocument();
  });

  it("shows a failed report list with a way to try again", async () => {
    const api = setup(sub, { "GET /workspaces/:ws/ttp-reports": reply(500, { detail: "Reports are down" }) });

    expect(await within(await reportsPanel()).findByTestId("load-error")).toHaveTextContent(
      "Could not load the reports",
    );
    fireEvent.click(within(await reportsPanel()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.called("GET /workspaces/ws_1/ttp-reports")).toHaveLength(2));
  });

  it("shows a spinner in the report list while it loads", async () => {
    setup(sub, { "GET /workspaces/:ws/ttp-reports": never });

    await screen.findByRole("heading", { name: sub.name });
    expect(within(await reportsPanel()).getByText("Loading…")).toBeInTheDocument();
  });

  it("links the boards the team's own reports come from", async () => {
    setup();

    expect(await screen.findByRole("link", { name: `#${board.number} ${board.title}` })).toHaveAttribute(
      "href",
      `/w/ws_1/i/${board.id}`,
    );
  });

  it("separates several boards with commas", async () => {
    const second = { ...board, id: `${board.id}_2`, number: board.number + 1, title: "Second board" };
    setup({ ...sub, own_investigations: [board, second] });

    const from = (await screen.findByRole("link", { name: "#2 Second board" })).parentElement!.parentElement!;
    expect(from).toHaveTextContent(`From #${board.number} ${board.title}, #2 Second board`);
  });

  it("leaves out the boards line when no board has a report on exactly this technique", async () => {
    setup(parent);

    await screen.findByRole("heading", { name: parent.name });
    expect(screen.queryByText(/^From/)).not.toBeInTheDocument();
  });

  it("shows what a report on the technique needs", async () => {
    setup();

    expect(await within(await templatePanel()).findByText("Required")).toBeInTheDocument();
    expect(within(await templatePanel()).getAllByText("At least one of:")).toHaveLength(2);
  });

  it("says there is no template when none resolves", async () => {
    setup(sub, { "GET /ttp-templates/resolve": reply(404, { detail: "No template" }) });

    expect(await within(await templatePanel()).findByText("No template.")).toBeInTheDocument();
  });

  it("shows a failed template load as an error, not as 'No template.'", async () => {
    setup(sub, { "GET /ttp-templates/resolve": reply(500, { detail: "Templates are down" }) });

    const error = await within(await templatePanel()).findByTestId("load-error");

    expect(error).toHaveTextContent("Could not load the template");
    expect(error).toHaveTextContent("Templates are down");
    expect(within(await templatePanel()).queryByText("No template.")).not.toBeInTheDocument();
  });

  it("loads the template again on Try again", async () => {
    const api = setup(sub, { "GET /ttp-templates/resolve": failOnce(resolved) });
    const error = await within(await templatePanel()).findByTestId("load-error");

    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));

    expect(await within(await templatePanel()).findByText("Required")).toBeInTheDocument();
    expect(api.called("GET /ttp-templates/resolve")).toHaveLength(2);
  });

  it("shows a spinner where the template goes while it loads", async () => {
    setup(sub, { "GET /ttp-templates/resolve": never });

    await screen.findByRole("heading", { name: sub.name });
    expect(within(await templatePanel()).getByText("Loading…")).toBeInTheDocument();
  });

  it("explains the technique in plain language and links its parent", async () => {
    setup();

    expect(await screen.findByText(`In plain language: ${sub.gloss}.`)).toBeInTheDocument();
    expect(screen.getByText(sub.description)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: sub.parent_id! })).toHaveAttribute(
      "href",
      `/w/ws_1/attack/${sub.parent_id}`,
    );
    expect(screen.queryByText("Detection")).not.toBeInTheDocument();
    expect(screen.queryByText("Sub-techniques")).not.toBeInTheDocument();
  });

  it("shows a parent technique's detection notes and links its sub-techniques", async () => {
    setup(parent);

    expect(await screen.findByText("Detection")).toBeInTheDocument();
    expect(screen.getByText(parent.detection)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: `${sub.attack_id} ${sub.name}` })).toHaveAttribute(
      "href",
      `/w/ws_1/attack/${sub.attack_id}`,
    );
    expect(screen.queryByText(/Sub-technique of/)).not.toBeInTheDocument();
  });

  it("leaves out the plain-language line when there is no gloss", async () => {
    setup({ ...sub, gloss: "" });

    await screen.findByRole("heading", { name: sub.name });
    expect(screen.queryByText(/In plain language/)).not.toBeInTheDocument();
  });
});
