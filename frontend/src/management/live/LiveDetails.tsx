import { useState, type ReactElement } from "react";
import { Link2 } from "lucide-react";
import { ObservablePill } from "@shared/board/ObservablePill";
import type { ManagementInvestigation } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { Seg } from "@shared/ui/Seg";
import { VettedBadge } from "./VettedBadge";

interface LiveDetailsProps {
  data: ManagementInvestigation;
  /** Opens a suggestion about one detail; absent when no report has reached Management. */
  onSuggest?: (observableId: string) => void;
}

/** The investigation's indicators and details, vetted or working, each with a Suggest button. */
export function LiveDetails({ data, onSuggest }: LiveDetailsProps): ReactElement {
  const [filter, setFilter] = useState<"all" | "vetted" | "working">("all");
  const rows = data.observables.filter((o) => filter === "all" || (filter === "vetted") === o.vetted);
  if (!data.observables.length) return <Empty title="No indicators or details recorded yet" />;
  return (
    <div className="col" style={{ gap: 10 }}>
      <Seg
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: "All" },
          { value: "vetted", label: "Vetted" },
          { value: "working", label: "Working" },
        ]}
      />
      <div className="panel mg-table-wrap">
        <table className="table">
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td>
                  <ObservablePill o={o} />
                </td>
                <td className="small muted nowrap">{o.mark}</td>
                <td>
                  <VettedBadge vetted={o.vetted} />
                </td>
                <td className="nowrap" style={{ textAlign: "right" }}>
                  {onSuggest && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Link2 size={13} />}
                      onClick={() => onSuggest(o.id)}
                      title="Suggest adding this to a report, or removing it"
                    >
                      Suggest
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
