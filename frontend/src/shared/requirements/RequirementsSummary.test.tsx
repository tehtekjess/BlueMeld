import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { mockApi, renderPage, reply } from "../../test/render";
import { RequirementsSummary } from "./RequirementsSummary";
import listSample from "../../test/fixtures/api/management-requirements.json";
import meManagement from "../../test/fixtures/api/me-management.json";
import type { Me, Requirement } from "@shared/types";

const recorded = listSample as unknown as Requirement[];
const [first, second] = recorded as [Requirement, Requirement, ...Requirement[]];
const me = meManagement as unknown as Me;

function open(rows: unknown) {
  mockApi({ "GET /requirements": rows });
  renderPage(<RequirementsSummary listKey={["test", "requirements"]} />, { me, path: "/" });
}

describe("What we need to know (Management's dashboard)", () => {
  it("lists each requirement in order with its answer, how sure, and when", async () => {
    open(recorded);

    const items = await screen.findAllByRole("listitem");
    expect(within(items[0]!).getByText(first.text)).toBeInTheDocument();
    expect(within(items[0]!).getByText(/^High confidence · answered /)).toBeInTheDocument();
    expect(within(items[1]!).getByText(second.text)).toBeInTheDocument();
    expect(
      within(items[1]!).getByText("No answer for the incident yet · Blue team 1 has its own answer."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage the requirements" })).toHaveAttribute("href", "/requirements");
  });

  it("says when an answered requirement opened again needs a fresh answer, and leaves out the closed ones", async () => {
    open([
      { ...first, status: "open" },
      { ...second, status: "closed" },
    ]);

    expect(await screen.findByText("Needs a fresh answer")).toBeInTheDocument();
    expect(screen.queryByText(second.text)).not.toBeInTheDocument();
  });

  it("says when every requirement is closed", async () => {
    open([{ ...first, status: "closed" }]);

    expect(await screen.findByText("Every requirement is closed.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage the requirements" })).toBeInTheDocument();
  });

  it("asks for requirements when there are none", async () => {
    open([]);

    expect(await screen.findByText(/No requirements yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add requirements" })).toBeInTheDocument();
  });

  it("says when the requirements could not load", async () => {
    open(reply(500, { detail: "Database unavailable" }));

    expect(await screen.findByText("Could not load the requirements")).toBeInTheDocument();
  });
});
