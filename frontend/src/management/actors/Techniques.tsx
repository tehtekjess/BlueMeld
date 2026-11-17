import type { ReactElement } from "react";
import { plural, tacticLabel } from "@shared/format";
import type { ActorSummary } from "@shared/types";

/** "What it did": the actor's techniques with their tactics and report counts. */
export function Techniques({ s }: { s: ActorSummary }): ReactElement | null {
  if (!s.techniques.length) return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>What it did</h3>
        <span className="badge">{s.techniques.length}</span>
      </div>
      <div className="mg-table-wrap">
        <table className="table">
          <tbody>
            {s.techniques.map((t) => (
              <tr key={t.id}>
                <td className="mono small nowrap">{t.id}</td>
                <td>
                  <b>{t.name}</b>
                  <div className="tiny muted">{t.tactics.map(tacticLabel).join(", ")}</div>
                </td>
                <td className="small muted nowrap">{plural(t.reports, "report")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
