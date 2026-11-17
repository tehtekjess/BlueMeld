import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import technique from "../../test/fixtures/api/technique.json";
import report from "../../test/fixtures/api/ttp-report.json";
import { TechniqueLabel } from "./TechniqueLabel";

const ref = report.technique;

describe("TechniqueLabel", () => {
  it("shows the technique's ID and name, with its gloss as the title", () => {
    render(<TechniqueLabel t={ref} />);

    expect(screen.getByTitle(ref.gloss)).toHaveTextContent(`${ref.id} ${ref.name}`);
  });

  it("takes the ID and name given separately", () => {
    render(<TechniqueLabel attackId={technique.attack_id} name={technique.name} />);

    expect(document.querySelector(".technique-label")).toHaveTextContent(`${technique.attack_id} ${technique.name}`);
    expect(document.querySelector(".technique-label")).not.toHaveAttribute("title");
  });

  it("shows the tactic after the name", () => {
    render(<TechniqueLabel t={ref} tactic="initial-access" />);

    expect(screen.getByText("· Initial access")).toBeInTheDocument();
  });

  it.each([
    ["no technique", {}],
    ["a technique without an ID", { t: { ...ref, id: "" } }],
    ["an empty ID", { attackId: "" }],
  ])("says there is no technique yet with %s", (_case, props) => {
    render(<TechniqueLabel {...props} />);

    expect(screen.getByText("No technique yet")).toBeInTheDocument();
  });
});
