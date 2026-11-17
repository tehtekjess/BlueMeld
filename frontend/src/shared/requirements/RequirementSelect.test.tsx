import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { mockApi, renderPage } from "../../test/render";
import { RequirementSelect } from "./RequirementSelect";
import teamSample from "../../test/fixtures/api/team-requirements.json";
import type { TeamRequirement } from "@shared/types";

const recorded = teamSample as unknown as TeamRequirement[];
const [first, second] = recorded as [TeamRequirement, TeamRequirement, ...TeamRequirement[]];

/** The select over a draft that starts filed under `start`, showing what the draft holds. */
function Draft({ start }: { start: string }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <RequirementSelect listKey={["test", "requirements"]} value={value} onChange={setValue} />
      <output>{`Filed under: ${value || "none"}`}</output>
    </>
  );
}

function open(rows: TeamRequirement[], start = "") {
  mockApi({ "GET /requirements": rows });
  renderPage(<Draft start={start} />);
}

describe("Requirement select", () => {
  it("offers the requirements not closed, numbered, and none", async () => {
    open([first, { ...second, status: "closed" }]);

    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Requirement" }), `1. ${first.text}`);

    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Not under a requirement",
      `1. ${first.text}`,
    ]);
    expect(screen.getByText(`Filed under: ${first.id}`)).toBeInTheDocument();
  });

  it("goes back to none when the chosen requirement has closed", async () => {
    open([first, { ...second, status: "closed" }], second.id);

    await waitFor(() => expect(screen.getByText("Filed under: none")).toBeInTheDocument());
    expect(screen.getByRole("combobox", { name: "Requirement" })).toHaveValue("");
  });

  it("shows nothing, and files under none, when every requirement is closed", async () => {
    open([{ ...first, status: "closed" }], first.id);

    await waitFor(() => expect(screen.getByText("Filed under: none")).toBeInTheDocument());
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});
