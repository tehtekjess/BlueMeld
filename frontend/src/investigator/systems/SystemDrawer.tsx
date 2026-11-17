// One system's drawer: its header, the merge it came from, and four sections (details,
// investigations, events, TTP reports).
import { useState, type ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import { api, ApiError, errorText, HTTP_STATUS } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import { plural } from "@shared/format";
import type { SystemHub } from "@shared/types";
import { useInvalidateSystems, useSystem } from "../data";
import { useSystemPanel } from "./context";
import { Drawer } from "./Drawer";
import { SystemDetails } from "./SystemDetails";
import { SystemEvents } from "./SystemEvents";
import { SystemHead } from "./SystemHead";
import { SystemInvestigations } from "./SystemInvestigations";
import { SystemTtps } from "./SystemTtps";

type View = "details" | "investigations" | "events" | "ttps";

export interface SystemDrawerProps {
  wsId: string;
  /** The system to show; a merged system's id shows the system it was merged into. */
  id: string;
}

/** The drawer for one system: loading and "not found" states, then the hub. */
export function SystemDrawer({ wsId, id }: SystemDrawerProps): ReactElement {
  const panel = useSystemPanel();
  const hub = useSystem(id);
  const [view, setView] = useState<View>("details");
  const s = hub.data;
  return (
    <Drawer
      label={s ? `System ${s.label}` : "System"}
      onClose={panel.close}
      head={s ? <SystemHead s={s} /> : <h2 className="sys-title">System</h2>}
    >
      {s ? <SystemBody wsId={wsId} s={s} view={view} onView={setView} /> : <HubStatus hub={hub} />}
    </Drawer>
  );
}

function HubStatus({ hub }: { hub: UseQueryResult<SystemHub> }): ReactElement {
  if (hub.isLoading) return <Loading />;
  const notFound = hub.error instanceof ApiError && hub.error.status === HTTP_STATUS.notFound;
  if (hub.error && !notFound)
    return <LoadError error={hub.error} onRetry={() => hub.refetch()} title="Could not load this system" />;
  return <Empty title="System not found">{hub.error ? errorText(hub.error) : null}</Empty>;
}

/** The system the user opened, when it was merged into this one. */
function mergedFromOf(s: SystemHub): { id: string; label: string } | null {
  if (s.requested_id === s.id) return null;
  return s.aliases?.find((a) => a.id === s.requested_id) ?? { id: s.requested_id, label: "The system you opened" };
}

/** Undoing merges into `s`: one at a time, each held until the systems have reloaded, so a second click
 * can't undo it again. Reopens the alias when it is the system the user opened. */
function useUndoMerge(
  wsId: string,
  s: SystemHub,
): { undo: (aliasId: string, label: string) => void; undoing: string | null } {
  const panel = useSystemPanel();
  const invalidate = useInvalidateSystems(wsId);
  const { running, run } = useExclusiveSubmit<string>();
  const undo = (aliasId: string, label: string): void =>
    void run(aliasId, async () => {
      await api.post(`/systems/${aliasId}/unmerge`);
      const opened = aliasId === s.requested_id;
      toast(opened && !s.aliases?.some((a) => a.id === aliasId) ? "Merge undone" : `${label} is its own system again`);
      await invalidate();
      if (opened) panel.open(aliasId);
    });
  return { undo, undoing: running };
}

function SystemBody({
  wsId,
  s,
  view,
  onView,
}: {
  wsId: string;
  s: SystemHub;
  view: View;
  onView: (v: View) => void;
}): ReactElement {
  const { undo, undoing } = useUndoMerge(wsId, s);
  const mergedFrom = mergedFromOf(s);
  return (
    <>
      {mergedFrom && (
        <div className="callout callout-info">
          <div className="grow">
            <b>{mergedFrom.label}</b> was merged into this system.
          </div>
          <Button
            size="sm"
            icon={<Undo2 size={13} />}
            busy={undoing === mergedFrom.id}
            disabled={undoing !== null}
            onClick={() => undo(mergedFrom.id, mergedFrom.label)}
          >
            Undo merge
          </Button>
        </div>
      )}
      <SystemTabs s={s} view={view} onView={onView} />
      {view === "details" && <SystemDetails wsId={wsId} s={s} onUndo={undo} undoing={undoing} />}
      {view === "investigations" && <SystemInvestigations wsId={wsId} investigations={s.investigations} />}
      {view === "events" && <SystemEvents wsId={wsId} id={s.id} />}
      {view === "ttps" && <SystemTtps wsId={wsId} reports={s.ttp_reports} />}
    </>
  );
}

function SystemTabs({ s, view, onView }: { s: SystemHub; view: View; onView: (v: View) => void }): ReactElement {
  const labels = useLabels();
  const one = (labels.investigation || "investigation").toLowerCase();
  const many = (labels.investigations || "investigations").toLowerCase();
  return (
    <nav className="sys-tabs" aria-label="System sections">
      <button type="button" className={cx(view === "details" && "active")} onClick={() => onView("details")}>
        Details
      </button>
      <button
        type="button"
        className={cx(view === "investigations" && "active")}
        onClick={() => onView("investigations")}
      >
        {plural(s.investigations.length, one, many)}
      </button>
      <button type="button" className={cx(view === "events" && "active")} onClick={() => onView("events")}>
        {plural(s.event_count, "event")}
      </button>
      <button type="button" className={cx(view === "ttps" && "active")} onClick={() => onView("ttps")}>
        {plural(s.ttp_reports.length, "TTP report")}
      </button>
    </nav>
  );
}
