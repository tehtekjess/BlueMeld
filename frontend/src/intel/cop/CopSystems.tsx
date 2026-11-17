import { useState, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { api } from "@shared/api";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { Empty } from "@shared/ui/Empty";
import { QueryView } from "@shared/ui/QueryView";
import type { CopSystem } from "@shared/types";
import { SearchBox } from "../common/SearchBox";
import { CopSystemModal } from "./CopSystemModal";
import { CopSystemsTable, type LinkedSystem } from "./CopSystemsTable";
import { useCopSystems, useRefreshCop } from "./data";

interface SystemFilters {
  layer: string;
  band: string;
  search: string;
}

/** The systems whose layer and band match, and whose label, role, zone, owner or an identifier
 * contains the search. */
function filterSystems(rows: CopSystem[], { layer, band, search }: SystemFilters): CopSystem[] {
  const s = search.toLowerCase();
  return rows.filter(
    (sys) =>
      (!layer || sys.layer === layer) &&
      (!band || sys.band === band) &&
      (!search.trim() ||
        [sys.label, sys.role, sys.zone, sys.owner, ...sys.identifiers.map((i) => i.value)].some((x) =>
          (x || "").toLowerCase().includes(s),
        )),
  );
}

/** The COP systems tab: filters, the systems table, and editing, retiring and unlinking. */
export function CopSystems(): ReactElement {
  const q = useCopSystems();
  const [search, setSearch] = useState("");
  const [layer, setLayer] = useState("");
  const [band, setBand] = useState("");
  const [editing, setEditing] = useState<CopSystem | "new" | null>(null);
  const [retire, setRetire] = useState<CopSystem | null>(null);
  const [unlink, setUnlink] = useState<LinkedSystem | null>(null);
  return (
    <>
      <div className="intel-filters">
        <select
          className="select"
          style={{ width: 200 }}
          value={layer}
          onChange={(e) => setLayer(e.target.value)}
          aria-label="Layer"
        >
          <option value="">Every layer</option>
          <option value="baseline">Baseline</option>
          <option value="red_infra">Red infrastructure</option>
        </select>
        <select
          className="select"
          style={{ width: 140 }}
          value={band}
          onChange={(e) => setBand(e.target.value)}
          aria-label="Band"
        >
          <option value="">Any band</option>
          <option value="blue">Blue</option>
          <option value="grey">Grey</option>
          <option value="red">Red</option>
        </select>
        <SearchBox value={search} onChange={setSearch} placeholder="Label, role, identifier" />
        <span className="spacer" />
        <Button icon={<Plus size={14} />} onClick={() => setEditing("new")}>
          New COP system
        </Button>
      </div>
      <div className="panel">
        <QueryView query={q} errorTitle="Could not load the COP systems">
          {(all) => (
            <SystemsPanelBody
              rows={filterSystems(all, { layer, band, search })}
              onEdit={setEditing}
              onRetire={setRetire}
              onUnlink={setUnlink}
            />
          )}
        </QueryView>
      </div>
      {editing && <CopSystemModal system={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {retire && <RetireConfirm system={retire} onClose={() => setRetire(null)} />}
      {unlink && <UnlinkConfirm linked={unlink} onClose={() => setUnlink(null)} />}
    </>
  );
}

interface SystemsPanelBodyProps {
  /** The systems that match the filters. */
  rows: CopSystem[];
  onEdit: (s: CopSystem) => void;
  onRetire: (s: CopSystem) => void;
  onUnlink: (l: LinkedSystem) => void;
}

function SystemsPanelBody({ rows, onEdit, onRetire, onUnlink }: SystemsPanelBodyProps): ReactElement {
  if (!rows.length) return <Empty title="No COP systems match" />;
  return <CopSystemsTable rows={rows} onEdit={onEdit} onRetire={onRetire} onUnlink={onUnlink} />;
}

function RetireConfirm({ system, onClose }: { system: CopSystem; onClose: () => void }): ReactElement {
  const refresh = useRefreshCop();
  return (
    <Confirm
      title={`Retire ${system.label}?`}
      body="It leaves the COP and future releases. Team systems stay on their maps; links to it are ignored."
      danger
      confirmLabel="Retire"
      onClose={onClose}
      onConfirm={async () => {
        await api.patch(`/cop/systems/${system.id}`, { retired: true }); // a failure stays in the dialog
        toast(`${system.label} retired`);
        refresh();
      }}
    />
  );
}

function UnlinkConfirm({ linked, onClose }: { linked: LinkedSystem; onClose: () => void }): ReactElement {
  const refresh = useRefreshCop();
  return (
    <Confirm
      title={`Unlink ${linked.label}?`}
      body={`${linked.workspace_name}'s system stays on its map but no longer maps to the COP system; its accepted reports leave the COP lines.`}
      confirmLabel="Unlink"
      onClose={onClose}
      onConfirm={async () => {
        await api.del(`/cop/links/${linked.system_id}`); // a failure stays in the dialog
        toast("Unlinked");
        refresh();
      }}
    />
  );
}
