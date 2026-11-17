import { useMemo, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { Seg } from "@shared/ui/Seg";
import type { TTPReport } from "@shared/types";
import { CardStream } from "../common/stream/CardStream";
import { EventList } from "../common/stream/EventList";
import { ObservableList } from "../common/stream/ObservableList";

type StreamView = "report" | "cards" | "events" | "observables";

interface StreamTabProps {
  t: TTPReport;
  onObservable: (id: string) => void;
}

/** The origin investigation, read-only: the report's thread, all cards, its cited events, or the
 * board's observables. */
export function StreamTab({ t, onObservable }: StreamTabProps): ReactElement {
  const [view, setView] = useState<StreamView>("report");
  const others = t.investigations.filter((i) => i.id !== t.investigation_id);
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row-wrap">
        <Seg
          value={view}
          onChange={setView}
          options={[
            { value: "report", label: "On this report" },
            { value: "cards", label: "All cards" },
            { value: "events", label: "Events" },
            { value: "observables", label: "Observables" },
          ]}
        />
        <span className="spacer" />
        <Link to={`/b/${t.investigation_id}`} className="small">
          Open the board
        </Link>
      </div>
      {others.length > 0 && (
        <div className="small muted">
          Also drawn from:{" "}
          {others.map((i, n) => (
            <span key={i.id}>
              {n > 0 && ", "}
              <Link to={`/b/${i.id}`}>
                #{i.number} {i.title}
              </Link>
            </span>
          ))}
        </div>
      )}
      <p className="muted small" style={{ margin: 0 }}>
        Read-only: the team owns its board. Comment on the report from the Intel zone, or post a note from the board.
      </p>
      {(view === "report" || view === "cards") && (
        <CardStream invId={t.investigation_id} onlyTtp={view === "report" ? t.id : null} scrollable={false} />
      )}
      {view === "events" && <CitedEvents t={t} />}
      {view === "observables" && (
        <ObservableList invId={t.investigation_id} onOpen={(o) => onObservable(o.observable_id)} />
      )}
    </div>
  );
}

/** Only the events the report cites (they may come from several boards), not the whole board. */
function CitedEvents({ t }: { t: TTPReport }): ReactElement {
  const eventIds = useMemo(() => new Set(t.events.map((e) => e.id)), [t.events]);
  return (
    <>
      <div className="muted small">Events this report cites are frozen while it is under review.</div>
      {eventIds.size ? (
        <EventList invId={t.investigation_id} events={t.events} />
      ) : (
        <div className="muted small">The report cites no events.</div>
      )}
    </>
  );
}
