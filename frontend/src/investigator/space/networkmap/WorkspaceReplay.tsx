import { useEffect, useRef, useState, type ReactElement } from "react";
import { api, qs } from "@shared/api";
import { useLabels } from "@shared/auth";
import { endOfUtcDay, plural } from "@shared/format";
import { ReplayPlayer } from "@shared/replay/ReplayPlayer";
import { toastError } from "@shared/toast";
import type { Investigation, Keyframes } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { QueryView } from "@shared/ui/QueryView";
import { Seg } from "@shared/ui/Seg";
import { boardHref, evidenceHref, useInvestigations } from "../../data";

type Scope = "investigation" | "campaign" | "workspace";

/** A loaded replay remembers its own scope: the title follows what is playing, not the switch. */
interface LoadedReplay {
  kf: Keyframes;
  scope: Scope;
}

/** The replay's query: a date range of the workspace, or one board. */
function replayParams(
  scope: Scope,
  { wsId, inv, from, to }: { wsId: string; inv: string; from: string; to: string },
): Record<string, string | undefined> {
  if (scope !== "workspace") return { scope, investigation_id: inv };
  return {
    scope,
    workspace_id: wsId,
    from: from ? `${from}T00:00:00Z` : undefined,
    to: to ? endOfUtcDay(to) : undefined,
  };
}

/** The events on the map in order: one board, a campaign, or the whole workspace over a date range. */
export function WorkspaceReplay({ wsId, onClose }: { wsId: string; onClose: () => void }): ReactElement {
  const invs = useInvestigations(wsId);
  const labels = useLabels();
  const [scope, setScope] = useState<Scope>("workspace");
  const [inv, setInv] = useState<string>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loaded, setLoaded] = useState<LoadedReplay | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (): Promise<void> => {
    setBusy(true);
    try {
      const params = replayParams(scope, { wsId, inv, from, to });
      setLoaded({ kf: await api.get<Keyframes>(`/replay${qs(params)}`), scope });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  // The whole workspace loads as soon as the replay opens.
  const firstLoad = useRef(load);
  useEffect(() => {
    void firstLoad.current();
  }, []);

  return (
    <div className="nmv nmv-replay">
      <div className="replay-scope">
        <Seg<Scope>
          value={scope}
          onChange={(s) => setScope(s)}
          options={[
            { value: "workspace", label: `This ${labels.workspace.toLowerCase() || "workspace"}` },
            { value: "investigation", label: "One board" },
            { value: "campaign", label: "Campaign" },
          ]}
        />
        {scope === "workspace" ? (
          <DateRange from={from} setFrom={setFrom} to={to} setTo={setTo} />
        ) : (
          <QueryView query={invs} errorTitle="Could not load the boards" loadingLabel="Loading the boards…">
            {(boards) => <BoardPicker boards={boards} value={inv} onChange={setInv} />}
          </QueryView>
        )}
        <Button variant="primary" busy={busy} disabled={scope !== "workspace" && !inv} onClick={load}>
          Load replay
        </Button>
        <span className="spacer" />
        <Button onClick={onClose}>Back to the map</Button>
      </div>
      <div className="replay-host">
        <ReplayBody wsId={wsId} loaded={loaded} workspace={labels.workspace} onClose={onClose} />
      </div>
    </div>
  );
}

function DateRange({
  from,
  setFrom,
  to,
  setTo,
}: {
  from: string;
  setFrom: (v: string) => void;
  to: string;
  setTo: (v: string) => void;
}): ReactElement {
  return (
    <>
      <input
        className="input narrow"
        type="date"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
        aria-label="From"
      />
      <input className="input narrow" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
    </>
  );
}

function BoardPicker({
  boards,
  value,
  onChange,
}: {
  /** The workspace's boards; only those with events are offered. */
  boards: readonly Investigation[];
  value: string;
  onChange: (id: string) => void;
}): ReactElement {
  const withEvents = boards.filter((i) => (i.event_count ?? 0) > 0);
  return (
    <select
      className="select"
      style={{ maxWidth: 360 }}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Board to replay"
    >
      <option value="">Pick a board…</option>
      {withEvents.map((i) => (
        <option key={i.id} value={i.id}>
          #{i.number} {i.title} ({plural(i.event_count ?? 0, "event")})
        </option>
      ))}
    </select>
  );
}

function replayTitle(scope: Scope, workspace: string): string {
  if (scope === "workspace") return `${workspace || "Workspace"} replay (draft)`;
  if (scope === "campaign") return "Campaign replay (draft)";
  return "Board replay (draft)";
}

function ReplayBody({
  wsId,
  loaded,
  workspace,
  onClose,
}: {
  wsId: string;
  loaded: LoadedReplay | null;
  /** The organization's name for a workspace. */
  workspace: string;
  onClose: () => void;
}): ReactElement {
  if (!loaded) return <Empty title="Choose what to replay" />;
  if (!loaded.kf.steps.length) return <Empty title="No events in this scope" />;
  return (
    <ReplayPlayer
      keyframes={loaded.kf}
      title={replayTitle(loaded.scope, workspace)}
      subtitle="Includes in-progress events; watermarked"
      onClose={onClose}
      showAnalystText
      evidenceHref={evidenceHref}
      investigationHref={(id) => boardHref(wsId, id)}
    />
  );
}
