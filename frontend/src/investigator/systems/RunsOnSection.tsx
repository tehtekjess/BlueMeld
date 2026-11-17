// "Runs on": the host a system is a guest of, and the guests that run on it.
import type { ReactElement } from "react";
import { Server } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { useSubmit } from "@shared/ui/useSubmit";
import { SystemPill } from "@shared/board/SystemPill";
import type { Band, SystemHub } from "@shared/types";
import { useSystems } from "../data";
import { useSystemPanel } from "./context";
import { SYSTEM_KIND_LABEL } from "./kinds";

export interface RunsOnSectionProps {
  wsId: string;
  s: SystemHub;
  /** Open the host picker. */
  onPickHost: () => void;
  /** Make the system no longer a guest; settles once the system has reloaded. */
  onClear: () => Promise<void>;
}

/** The system's host (with Change and Clear) and the systems running on it. */
export function RunsOnSection({ wsId, s, onPickHost, onClear }: RunsOnSectionProps): ReactElement {
  const panel = useSystemPanel();
  const all = useSystems(wsId);
  const bandOf = (id: string): Band => all.data?.find((x) => x.id === id)?.band ?? "grey";
  const host = s.runs_on;
  // busy until the system reloads without its host: a second click would send it again
  const clear = useSubmit(onClear);
  return (
    <section>
      <div className="section-title">Runs on</div>
      <div className="row-wrap" style={{ gap: 6, marginTop: 4 }}>
        {host ? (
          <SystemPill s={{ label: host.label, band: bandOf(host.id) }} onClick={() => panel.open(host.id)} />
        ) : (
          <span className="muted small">Not a guest of another system.</span>
        )}
        <span className="spacer" />
        <Button size="sm" icon={<Server size={13} />} onClick={onPickHost}>
          {host ? "Change host" : "Pick a host"}
        </Button>
        {host && (
          <Button size="sm" variant="ghost" busy={clear.busy} onClick={() => void clear.submit()}>
            Clear
          </Button>
        )}
      </div>
      {s.guests.length > 0 && (
        <>
          <div className="small muted" style={{ marginTop: 8 }}>
            Guests running on it
          </div>
          <div className="row-wrap" style={{ gap: 6, marginTop: 4 }}>
            {s.guests.map((g) => (
              <SystemPill
                key={g.id}
                s={{ label: g.label, band: bandOf(g.id) }}
                onClick={() => panel.open(g.id)}
                title={`${g.label} (${SYSTEM_KIND_LABEL[g.kind] || g.kind})`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
