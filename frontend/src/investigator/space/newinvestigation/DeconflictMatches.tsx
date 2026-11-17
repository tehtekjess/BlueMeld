import type { ReactElement } from "react";
import { AlertTriangle, Link2, LogIn } from "lucide-react";
import type { Investigation } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { StatusPill } from "@shared/ui/StatusPill";
import type { DeconflictMatch } from "./useDeconflict";

/** A match lists at most this many shared observables, then "+N". */
const SHOWN_OBSERVABLES = 4;
const PERCENT = 100;

interface DeconflictMatchesProps {
  matches: readonly DeconflictMatch[];
  checking: boolean;
  /** The title is filled in, so the new board can be created and linked. */
  canCreate: boolean;
  onJoin: (inv: Investigation) => void;
  onCreateLinked: (inv: Investigation) => void;
}

/** Existing boards that look like the new one, each with Join and Create and link as related. */
export function DeconflictMatches({
  matches,
  checking,
  canCreate,
  onJoin,
  onCreateLinked,
}: DeconflictMatchesProps): ReactElement {
  return (
    <div className="deconf">
      <div className="row" style={{ gap: 6, marginBottom: 8 }}>
        <AlertTriangle size={15} color="var(--warn)" />
        <b>This looks like existing work</b>
        {checking && <span className="spinner" style={{ width: 12, height: 12 }} />}
      </div>
      <div className="col" style={{ gap: 8 }}>
        {matches.map((m) => (
          <div key={m.investigation.id} className="deconf-item">
            <div className="row" style={{ gap: 6 }}>
              <span className="mono muted">#{m.investigation.number}</span>
              <b className="grow ellipsis">{m.investigation.title}</b>
              <StatusPill status={m.investigation.status} />
            </div>
            <MatchReason m={m} />
            <div className="row-wrap" style={{ gap: 6, marginTop: 6 }}>
              <Button size="sm" icon={<LogIn size={13} />} onClick={() => onJoin(m.investigation)}>
                Join #{m.investigation.number}
              </Button>
              <Button
                size="sm"
                icon={<Link2 size={13} />}
                disabled={!canCreate}
                onClick={() => onCreateLinked(m.investigation)}
              >
                Create and link as related
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Why a board matched: the observables it shares, and how similar its text is. */
function MatchReason({ m }: { m: DeconflictMatch }): ReactElement {
  const shared = m.shared_observables;
  return (
    <div className="small muted">
      {shared.length > 0 && (
        <>
          shares <span className="mono">{shared.slice(0, SHOWN_OBSERVABLES).join(", ")}</span>
          {shared.length > SHOWN_OBSERVABLES && ` +${shared.length - SHOWN_OBSERVABLES}`}
        </>
      )}
      {m.similarity > 0 && (
        <>
          {" "}
          {shared.length > 0 && "·"} text {Math.round(m.similarity * PERCENT)}% similar
        </>
      )}
    </div>
  );
}
