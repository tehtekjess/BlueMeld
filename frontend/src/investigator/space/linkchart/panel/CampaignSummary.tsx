import { useRef, useState, type ReactElement } from "react";
import { Crosshair, Maximize2, Minimize2, PenLine, Play, Shield } from "lucide-react";
import type { Campaign, ThreatActor } from "@shared/types";
import { Button } from "@shared/ui/Button";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { useLatestChoice } from "@shared/ui/useLatestSave";
import { useSubmit } from "@shared/ui/useSubmit";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";
import type { PatchCampaign } from "./campaignApi";

interface SummaryProps {
  ctx: ChartCtx;
  g: VGroup;
  c: Campaign;
  /** The threat actors to suspect, as loaded. */
  actors: QueryLike<ThreatActor[]>;
  patch: PatchCampaign;
}

/** The top of a campaign's panel: its name, suspected actor, actions, and what else joined it. */
export function CampaignSummary({ ctx, g, c, actors, patch }: SummaryProps): ReactElement {
  return (
    <div className="lc-sec">
      <div className="row-wrap" style={{ gap: 6 }}>
        <span className="badge badge-accent">Candidate campaign</span>
        {c.status === "closed" && <span className="badge badge-outline">closed</span>}
      </div>
      <CampaignName readOnly={ctx.readOnly} c={c} patch={patch} />
      <CampaignActor readOnly={ctx.readOnly} c={c} actors={actors} patch={patch} />
      <CampaignActions ctx={ctx} g={g} c={c} patch={patch} />
      {g.data.also.length > 0 && (
        <div className="small muted">
          Also connected to this group:{" "}
          {g.data.also.map((id) => ctx.campaigns.get(id)?.name || "another campaign").join(", ")}. A shared observable
          joined them; mark it common on the board if it shouldn't.
        </div>
      )}
      {g.data.new_since_closed.length > 0 && (
        <div className="small" style={{ color: "var(--accent)" }}>
          New boards joined after it was closed:{" "}
          {g.data.new_since_closed.map((id) => `#${ctx.boards.get(id)?.number}`).join(", ")}.
        </div>
      )}
    </div>
  );
}

/** The name, renamed in place. The box starts from the name as it is when the rename opens (a teammate may
 * have renamed it since the panel opened). A failed save keeps the field open with the typed name. */
function CampaignName({ readOnly, c, patch }: { readOnly: boolean; c: Campaign; patch: PatchCampaign }): ReactElement {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(c.name);
  const [failed, setFailed] = useState(false);
  const typed = useRef(name);
  typed.current = name;
  const save = useSubmit(async () => {
    const sent = name;
    const saved = await patch({ name: sent }, "Renamed");
    setFailed(!saved);
    // typed on while it saved: the box stays open with that, to save again
    if (saved && typed.current === sent) setRenaming(false);
  });
  const startRename = (): void => {
    setName(c.name);
    setFailed(false);
    setRenaming(true);
  };
  if (renaming)
    return (
      <div className="row" style={{ gap: 6 }}>
        <input
          className="input grow"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Campaign name"
          aria-invalid={failed || undefined}
          autoFocus
        />
        {failed && <span className="badge badge-danger">Not saved</span>}
        <Button size="sm" variant="primary" busy={save.busy} onClick={() => void save.submit()}>
          Save
        </Button>
      </div>
    );
  return (
    <h2>
      {c.name}{" "}
      {!readOnly && (
        <button type="button" className="lc-back" onClick={startRename} aria-label="Rename">
          <PenLine size={13} />
        </button>
      )}
    </h2>
  );
}

function CampaignActor({
  readOnly,
  c,
  actors,
  patch,
}: {
  readOnly: boolean;
  c: Campaign;
  actors: QueryLike<ThreatActor[]>;
  patch: PatchCampaign;
}): ReactElement {
  return (
    <div className="row-wrap" style={{ gap: 6 }}>
      <Shield size={13} className="muted" />
      {readOnly ? (
        <span className="small">{c.threat_actor ? `${c.threat_actor.name}?` : "No suspected actor"}</span>
      ) : (
        <QueryView query={actors} errorTitle="Could not load the threat actors" loadingLabel="Loading the actors…">
          {(list) => <ActorSelect c={c} actors={list} patch={patch} />}
        </QueryView>
      )}
    </div>
  );
}

/** The suspected actor, saved when it changes: one save at a time, the last choice winning. */
function ActorSelect({
  c,
  actors,
  patch,
}: {
  c: Campaign;
  actors: readonly ThreatActor[];
  patch: PatchCampaign;
}): ReactElement {
  const actor = useLatestChoice(c.threat_actor_id ?? "", (v: string) => patch({ threat_actor_id: v || null }));
  return (
    <select
      className="select"
      style={{ maxWidth: 240 }}
      value={actor.value}
      onChange={(e) => actor.choose(e.target.value)}
      aria-label="Suspected actor"
    >
      <option value="">No suspected actor</option>
      {actors.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  );
}

function CampaignActions({ ctx, g, c, patch }: Omit<SummaryProps, "actors">): ReactElement {
  const closed = c.status === "closed";
  // busy until the chart has reloaded with the new status, so a second click doesn't send it again
  const toggleClosed = useSubmit(() =>
    patch(
      { status: closed ? "open" : "closed" },
      closed ? "Reopened" : "Closed. It leaves the working set; it stays in the ATT&CK view and replays.",
    ),
  );
  return (
    <div className="row-wrap" style={{ gap: 6 }}>
      <Button size="sm" icon={<Crosshair size={13} />} onClick={() => ctx.focus({ kind: "group", id: g.id })}>
        Focus
      </Button>
      {!closed && (
        <Button
          size="sm"
          icon={g.collapsed ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
          onClick={() => ctx.setCollapsed(g.id, !g.collapsed)}
        >
          {g.collapsed ? "Expand" : "Collapse"}
        </Button>
      )}
      {!ctx.readOnly && (
        <Button size="sm" busy={toggleClosed.busy} onClick={() => void toggleClosed.submit()}>
          {closed ? "Reopen campaign" : "Close campaign"}
        </Button>
      )}
      <Button size="sm" icon={<Play size={13} />} onClick={() => ctx.replay(c.id)}>
        Replay
      </Button>
    </div>
  );
}
