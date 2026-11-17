import { useState, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { SearchBox } from "../common/SearchBox";
import { useTemplates } from "./data";
import { levelId, type TemplateRow } from "./fields";
import { LevelEditor } from "./LevelEditor";
import { TechniquePickModal } from "./TechniquePickModal";

/** A technique picked for a new override that has not been saved yet. */
interface NewOverride {
  attack_id: string;
  name: string;
}

/** The TTP template editor (Libraries): the base template every report starts from, and
 * per-technique overrides. */
export function TemplatesEditor(): ReactElement {
  const q = useTemplates();
  const [sel, setSel] = useState<string>("base");
  const [extra, setExtra] = useState<NewOverride | null>(null);
  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState(false);
  const rows = q.data ?? [];
  const find = (id: string) => rows.find((r) => levelId(r.attack_id) === id);
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title="Could not load the TTP templates" />;
  if (q.isLoading) return <Loading />;
  return (
    <div className="tpl-grid">
      <TemplateList
        rows={rows}
        unsaved={extra && !find(extra.attack_id) ? extra : null}
        sel={sel}
        search={search}
        onSearch={setSearch}
        onSelect={setSel}
        onNew={() => setPicking(true)}
      />
      <section className="tpl-main">
        <SelectedLevel
          sel={sel}
          row={find(sel)}
          extra={extra}
          onDeleted={() => {
            setSel("base");
            setExtra(null);
          }}
        />
      </section>
      {picking && (
        <TechniquePickModal
          onClose={() => setPicking(false)}
          onPick={(t) => {
            setPicking(false);
            if (!find(t.attack_id)) setExtra({ attack_id: t.attack_id, name: t.name });
            setSel(t.attack_id);
          }}
        />
      )}
    </div>
  );
}

interface SelectedLevelProps {
  /** The selected level's id. */
  sel: string;
  /** The stored level, when there is one. */
  row: TemplateRow | undefined;
  extra: NewOverride | null;
  onDeleted: () => void;
}

/** The editor for the selected level: a stored one, or the override just picked. */
function SelectedLevel({ sel, row, extra, onDeleted }: SelectedLevelProps): ReactElement {
  if (!row && !(extra !== null && sel === extra.attack_id)) return <Empty title="Pick a template" />;
  return (
    <LevelEditor
      key={sel}
      attackId={sel === "base" ? null : sel}
      name={row?.name || extra?.name || sel}
      row={row}
      onDeleted={onDeleted}
    />
  );
}

interface TemplateListProps {
  rows: TemplateRow[];
  /** A picked technique with no stored override yet, listed first. */
  unsaved: NewOverride | null;
  sel: string;
  search: string;
  onSearch: (search: string) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
}

function TemplateList({ rows, unsaved, sel, search, onSearch, onSelect, onNew }: TemplateListProps): ReactElement {
  const s = search.toLowerCase();
  const list = rows.filter(
    (r) => !search.trim() || levelId(r.attack_id).toLowerCase().includes(s) || r.name.toLowerCase().includes(s),
  );
  return (
    <aside className="panel tpl-list">
      <div className="panel-head">
        <SearchBox value={search} onChange={onSearch} placeholder="Technique" />
        <Button size="sm" icon={<Plus size={13} />} onClick={onNew}>
          New override
        </Button>
      </div>
      <ul>
        {unsaved && (
          <li>
            <button
              type="button"
              className={cx("tpl-item", sel === unsaved.attack_id && "on")}
              onClick={() => onSelect(unsaved.attack_id)}
            >
              <span className="mono">{unsaved.attack_id}</span> {unsaved.name}{" "}
              <span className="badge badge-warn">unsaved</span>
            </button>
          </li>
        )}
        {list.map((r) => (
          <TemplateItem key={levelId(r.attack_id)} r={r} on={sel === levelId(r.attack_id)} onSelect={onSelect} />
        ))}
      </ul>
    </aside>
  );
}

function TemplateItem({
  r,
  on,
  onSelect,
}: {
  r: TemplateRow;
  on: boolean;
  onSelect: (id: string) => void;
}): ReactElement {
  return (
    <li>
      <button
        type="button"
        className={cx("tpl-item", on && "on", !r.attack_id && "base")}
        onClick={() => onSelect(levelId(r.attack_id))}
      >
        {r.attack_id ? <span className="mono">{r.attack_id}</span> : <b>Base template</b>} {r.attack_id && r.name}
        <span className="muted tiny">
          {" "}
          · {r.fields.length} field{r.fields.length === 1 ? "" : "s"}
        </span>
      </button>
    </li>
  );
}
