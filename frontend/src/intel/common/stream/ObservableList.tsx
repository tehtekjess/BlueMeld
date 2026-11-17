import type { ReactElement } from "react";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { ObservablePill } from "@shared/board/ObservablePill";
import { OtherBoards } from "@shared/board/OtherBoards";
import type { InvestigationObservable } from "@shared/types";
import { IocStateBadge } from "../IocStateBadge";
import { useBoardObservables } from "./data";

interface ObservableListProps {
  invId: string;
  onOpen?: (o: InvestigationObservable) => void;
}

/** The observables tagged on a board, with their IOC state and the other boards they are on (links to
 * their readers). */
export function ObservableList({ invId, onOpen }: ObservableListProps): ReactElement {
  const obs = useBoardObservables(invId);
  if (queryFailed(obs))
    return <LoadError error={obs.error} onRetry={() => obs.refetch()} title="Could not load the observables" />;
  if (obs.isLoading) return <Loading />;
  const rows = obs.data ?? [];
  if (!rows.length) return <Empty title="No observables tagged" />;
  return (
    <div className="table-wrap">
      <table className="table">
        <tbody>
          {rows.map((o) => (
            <tr key={o.observable_id}>
              <td>
                <ObservablePill o={o} onClick={onOpen ? () => onOpen(o) : undefined} />
              </td>
              <td className="nowrap">
                <IocStateBadge state={o.ioc} />
              </td>
              <td className="small muted">
                {o.mark}
                {o.system && <> · names {o.system.label}</>}
                {o.other_investigations > 0 && (
                  <>
                    {" · "}
                    <OtherBoards
                      count={o.other_investigations}
                      boards={o.other_boards}
                      lead="on"
                      className="linklike"
                      to={(other) => `/b/${other.id}`}
                      more={onOpen ? { label: "see the observable", onClick: () => onOpen(o) } : undefined}
                    />
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
