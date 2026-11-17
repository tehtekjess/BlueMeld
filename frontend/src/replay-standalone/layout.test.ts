import { afterEach, describe, expect, it } from "vitest";
import { screen } from "@testing-library/dom";
import type { Keyframes } from "../shared/types";
import { workspaceKeyframes } from "../shared/replay/replayTestKit";
import { buildPlayer } from "./layout";

/** The page's root, as the backend writes it, with these data attributes. */
function page(data: Record<string, string>, kf: Keyframes = workspaceKeyframes(), tlp = "AMBER") {
  const root = document.createElement("div");
  Object.assign(root.dataset, data);
  document.body.append(root);
  const ui = buildPlayer(root, kf, tlp);
  return { root, ui };
}

afterEach(() => document.body.replaceChildren());

describe("standalone replay page", () => {
  it("names the report and its version, and stamps the TLP", () => {
    page({ title: "Finance breach", version: "3", org: "Example Corp" });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Finance breach · v3");
    expect(screen.getByText("TLP:AMBER")).toHaveAttribute("data-tlp", "AMBER");
  });

  it("says in its footer whose it is, its TLP, when it was made, and that it plays offline", () => {
    const kf = workspaceKeyframes();

    page({ title: "Finance breach", version: "3", org: "Example Corp" }, kf, "GREEN");

    expect(screen.getByText(`Example Corp · TLP:GREEN · generated ${kf.generated_at} · plays offline`)).toBeVisible();
  });

  it("still builds when the page names nothing", () => {
    page({}, { ...workspaceKeyframes(), generated_at: "" }, "");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(" · v");
    expect(screen.getByText(" · TLP: · generated  · plays offline", { normalizer: (t) => t })).toBeVisible();
  });

  it("has the transport buttons, the scrubber and the speed (normal to start)", () => {
    const { ui } = page({});

    expect(screen.getAllByRole("button").map((b) => b.getAttribute("title"))).toEqual([
      "First (Home)",
      "Back (←)",
      "Play/pause (space)",
      "Forward (→)",
      "Last (End)",
      "Loop",
      "Pause on each step",
      "Jump to first red-to-blue contact",
      "Presentation mode (F)",
    ]);
    expect(screen.getByRole("slider", { name: "Scrub" })).toBe(ui.slider);
    expect(screen.getByRole("combobox", { name: "Speed" })).toHaveValue("normal");
    expect([...ui.speed.options].map((o) => o.textContent)).toEqual(["Slow", "Normal", "Fast"]);
  });

  it("has no first-contact button when the replay has no first contact", () => {
    page({}, { ...workspaceKeyframes(), first_contact_step: null });

    expect(screen.queryByRole("button", { name: "First contact" })).not.toBeInTheDocument();
  });
});
