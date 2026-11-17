import { useMemo, useState, type ReactElement } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { useLabels } from "@shared/auth";
import { typeLabel } from "@shared/observables/labels";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import { ObservableModal } from "./common/ObservableModal";
import { PageHead } from "./common/PageHead";
import { SearchBox } from "./common/SearchBox";
import { WorkspaceFilter } from "./common/WorkspaceFilter";
import { filterIocs, useIocCounts, useIocs, type IocRow, type IocTab } from "./iocs/data";
import { IocTable } from "./iocs/IocTable";

const WORKSPACE_FILTER_WIDTH_PX = 190;

/** IOC vetting: hunters flag candidates; the Intel cell confirms or rejects them. Only
 * confirmed IOCs are released in advisories and feed the COP's red-infrastructure layer. */
export function Iocs(): ReactElement {
  const labels = useLabels();
  const [tab, setTab] = useState<IocTab>("candidate");
  const [ws, setWs] = useState("");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<IocRow | null>(null);
  const query = useIocs(tab);
  const counts = useIocCounts();
  // the type chosen stays offered when the tab has none of it, so the filter never applies unseen
  const types = useMemo(
    () => [...new Set([...(query.data ?? []).map((o) => o.type), ...(type ? [type] : [])])].sort(),
    [query.data, type],
  );
  const rows = filterIocs(query.data ?? [], ws, type, q);
  const n = (s: IocTab) => (counts.data ?? []).filter((o) => o.ioc === s).length;
  const handleDecided = () => {
    void query.refetch();
    void counts.refetch();
  };
  return (
    <div className="page">
      <PageHead
        title="IOCs"
        sub={`Hunters flag indicators on their boards; the ${labels.intel_cell} confirms or rejects them. Confirmed IOCs are the only observables released in ${(labels.bulletins || "advisories").toLowerCase()}, and vetted IPs and domains feed the COP's red-infrastructure layer.`}
      />
      <div style={{ marginBottom: 12 }}>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "candidate", label: "Awaiting confirmation", count: n("candidate") },
            { value: "yes", label: "Confirmed", count: n("yes") },
            { value: "no", label: "Rejected", count: n("no") },
          ]}
        />
      </div>
      <div className="intel-filters">
        <WorkspaceFilter value={ws} onChange={setWs} widthPx={WORKSPACE_FILTER_WIDTH_PX} />
        <select
          className="select"
          style={{ width: 170 }}
          value={type}
          onChange={(e) => setType(e.target.value)}
          aria-label="Type"
        >
          <option value="">Any type</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {typeLabel(t)}
            </option>
          ))}
        </select>
        <SearchBox value={q} onChange={setQ} placeholder="Value or note" />
      </div>
      <div className="panel">
        <IocBody query={query} rows={rows} tab={tab} onOpen={setOpen} onDecided={handleDecided} />
      </div>
      {open && <ObservableModal id={open.id} workspaceName={open.workspace_name} onClose={() => setOpen(null)} />}
    </div>
  );
}

interface IocBodyProps {
  query: UseQueryResult<IocRow[]>;
  rows: IocRow[];
  tab: IocTab;
  onOpen: (o: IocRow) => void;
  onDecided: () => void;
}

function IocBody({ query, rows, tab, onOpen, onDecided }: IocBodyProps): ReactElement {
  if (queryFailed(query))
    return <LoadError error={query.error} onRetry={() => query.refetch()} title="Could not load the IOCs" />;
  if (query.isLoading) return <Loading />;
  if (!rows.length)
    return (
      <Empty icon={<ListChecks size={28} />} title={tab === "candidate" ? "No IOC candidates waiting" : "None here"} />
    );
  return <IocTable rows={rows} onOpen={onOpen} onDecided={onDecided} />;
}
