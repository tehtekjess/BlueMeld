import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ActorReplay } from "../types";
import recorded from "../../test/fixtures/api/intel-actor-replay.json";
import { ActorReplayView } from "./ActorReplayView";
import { workspaceKeyframes } from "./replayTestKit";

vi.mock("../map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./replayTestKit")).FakeCanvas }));

/** The recorded per-enclave replay (one enclave). */
const perEnclave = (): ActorReplay => structuredClone(recorded) as unknown as ActorReplay;
const enclave = perEnclave().enclaves![0]!;
const steps = (n: number) => screen.getByText((_, el) => el?.textContent === `Step 0 of ${n}`);

/** The recorded replay with a second enclave: another team's copy of the network. */
function twoEnclaves(): ActorReplay {
  const r = perEnclave();
  const other = { workspace_id: `${enclave.workspace_id}_2`, name: "Blue team 2", keyframes: workspaceKeyframes() };
  return { ...r, enclaves: [...r.enclaves!, other] };
}

describe("replay by threat actor", () => {
  it("plays the actor's one enclave under the actor's name", () => {
    render(<ActorReplayView replay={perEnclave()} />);

    expect(screen.getByText(recorded.actor.name)).toBeInTheDocument();
    expect(screen.getByText(enclave.name)).toBeInTheDocument();
    expect(steps(enclave.keyframes.steps.length)).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("takes a title in place of the actor's name", () => {
    render(<ActorReplayView replay={perEnclave()} title="Brief v2" />);

    expect(screen.getByText("Brief v2")).toBeInTheDocument();
    expect(screen.queryByText(recorded.actor.name)).not.toBeInTheDocument();
  });

  it("offers a tab per enclave, each with its step count, and plays the one picked", () => {
    const replay = twoEnclaves();
    const second = replay.enclaves![1]!;
    render(<ActorReplayView replay={replay} />);
    expect(screen.getByText(`${enclave.name} · enclave 1 of 2`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: `${second.name} ${second.keyframes.steps.length}` }));

    expect(screen.getByRole("tab", { name: new RegExp(second.name) })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(`${second.name} · enclave 2 of 2`)).toBeInTheDocument();
    expect(steps(second.keyframes.steps.length)).toBeInTheDocument();
  });

  it("says there is nothing to replay when no enclave has the actor", () => {
    render(<ActorReplayView replay={{ ...perEnclave(), enclaves: [] }} />);

    expect(screen.getByText("Nothing to replay")).toBeInTheDocument();
    expect(screen.getByText("No accepted reports for this actor yet.")).toBeInTheDocument();
  });

  it("plays the actor across the common operating picture", () => {
    const keyframes = workspaceKeyframes();

    render(<ActorReplayView replay={{ ...perEnclave(), mode: "cop", enclaves: undefined, keyframes }} />);

    expect(screen.getByText("Across the common operating picture")).toBeInTheDocument();
    expect(steps(keyframes.steps.length)).toBeInTheDocument();
  });

  it.each([
    ["no keyframes", undefined],
    ["no steps", { ...workspaceKeyframes(), steps: [] }],
  ])("says there is nothing to replay on the common operating picture with %s", (_name, keyframes) => {
    render(<ActorReplayView replay={{ ...perEnclave(), mode: "cop", enclaves: undefined, keyframes }} />);

    expect(screen.getByText("Nothing to replay")).toBeInTheDocument();
  });
});
