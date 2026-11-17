import { useState, type ReactElement } from "react";
import type { ActorReplay } from "../types";
import { Empty } from "../ui/Empty";
import { Tabs } from "../ui/Tabs";
import { ReplayPlayer, type ReplayPlayerProps } from "./ReplayPlayer";

export type ActorReplayViewProps = { replay: ActorReplay; title?: string } & Omit<
  ReplayPlayerProps,
  "keyframes" | "title" | "subtitle"
>;

type Enclave = NonNullable<ActorReplay["enclaves"]>[number];

/** Replay by threat actor: one player on the COP (shared_network), or side-by-side tabs per
 * enclave (separate_enclaves, where each team's network is its own copy). */
export function ActorReplayView({ replay, title, ...rest }: ActorReplayViewProps): ReactElement {
  const enclaves = replay.enclaves ?? [];
  const [tab, setTab] = useState<string>(enclaves[0]?.workspace_id || "");
  const name = title || replay.actor.name;
  if (replay.mode === "cop") return <CopReplay replay={replay} title={name} {...rest} />;
  const cur = enclaves.find((e) => e.workspace_id === tab) ?? enclaves[0];
  if (!cur) return <NothingToReplay />;
  return (
    <div className="actor-replay">
      {enclaves.length > 1 && (
        <Tabs
          value={cur.workspace_id}
          onChange={setTab}
          tabs={enclaves.map((e) => ({ value: e.workspace_id, label: e.name, count: e.keyframes.steps.length }))}
        />
      )}
      <ReplayPlayer
        key={cur.workspace_id}
        keyframes={cur.keyframes}
        title={name}
        subtitle={enclaveSubtitle(cur, enclaves)}
        {...rest}
      />
    </div>
  );
}

/** The actor on the common operating picture. */
function CopReplay({ replay, title, ...rest }: ActorReplayViewProps): ReactElement {
  if (!replay.keyframes?.steps.length) return <NothingToReplay />;
  return (
    <ReplayPlayer keyframes={replay.keyframes} title={title} subtitle="Across the common operating picture" {...rest} />
  );
}

/** The enclave's name, and which of several it is. */
function enclaveSubtitle(cur: Enclave, enclaves: readonly Enclave[]): string {
  if (enclaves.length <= 1) return cur.name;
  return `${cur.name} · enclave ${enclaves.indexOf(cur) + 1} of ${enclaves.length}`;
}

function NothingToReplay(): ReactElement {
  return <Empty title="Nothing to replay">No accepted reports for this actor yet.</Empty>;
}
