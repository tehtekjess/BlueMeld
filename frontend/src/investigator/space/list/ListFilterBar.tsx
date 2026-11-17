import { useId, useRef, useState, type ReactElement } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { cx } from "@shared/ui/cx";
import { useEscapeLayer } from "@shared/ui/escapeLayer";
import { useOutsidePress } from "@shared/ui/useOutsidePress";
import { STATUS_FILTERS, type ListFilterValues, type StatusFilter } from "./listFilters";

interface ListFilterBarProps {
  filters: ListFilterValues;
  setFilter: <K extends keyof ListFilterValues>(key: K, value: ListFilterValues[K]) => void;
  /** How many investigations each status would show. */
  counts: Partial<Record<StatusFilter, number>>;
  /** The observable filter, which the server answers. */
  host: string;
  setHost: (v: string) => void;
  /** The server is being asked about the observable. */
  hostLoading: boolean;
}

type SearchProps = Omit<ListFilterBarProps, "counts">;

/** A filter from the panel that is filled in: its name, its value, and how to empty it. */
interface ActiveFilter {
  name: string;
  value: string;
  clear: () => void;
}

function activeFilters({ filters, setFilter, host, setHost }: SearchProps): ActiveFilter[] {
  const all: ActiveFilter[] = [
    { name: "Technique", value: filters.technique, clear: () => setFilter("technique", "") },
    { name: "Observable", value: host, clear: () => setHost("") },
    { name: "Opened from", value: filters.from, clear: () => setFilter("from", "") },
    { name: "Opened to", value: filters.to, clear: () => setFilter("to", "") },
  ];
  return all.filter((f) => f.value.trim());
}

/** The filters over the investigation list: the status tabs, then the search box on the right, with
 * technique, observable and opening dates in a panel that drops from it. The filled-in ones show as
 * chips under the bar, so a short list never hides why. */
export function ListFilterBar({ counts, ...search }: ListFilterBarProps): ReactElement {
  const active = activeFilters(search);
  return (
    <div className="list-filters">
      <StatusTabs status={search.filters.status} onChange={(s) => search.setFilter("status", s)} counts={counts} />
      <ListSearch {...search} active={active.length} />
      {active.length > 0 && <FilterChips active={active} />}
    </div>
  );
}

function ListSearch(props: SearchProps & { active: number }): ReactElement {
  const { filters, setFilter, active } = props;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const toggle = useRef<HTMLButtonElement | null>(null);
  const panelId = useId();
  // Done and Escape close it from inside, so the focus goes back to the button rather than to the page;
  // a press outside leaves the focus where the press put it.
  const closeToButton = (): void => {
    setOpen(false);
    toggle.current?.focus();
  };
  useEscapeLayer(closeToButton, open);
  useOutsidePress([ref], () => setOpen(false), { active: open });
  return (
    <div className="list-search" ref={ref}>
      <div className="search-box">
        <Search size={14} />
        <input
          className="input"
          placeholder="Search title, summary, #"
          aria-label="Search"
          value={filters.text}
          onChange={(e) => setFilter("text", e.target.value)}
        />
      </div>
      <Button
        ref={toggle}
        size="sm"
        className={cx(active > 0 && "filters-on")}
        icon={<SlidersHorizontal size={13} />}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        Filters
        {active > 0 && <span className="badge badge-accent">{active}</span>}
      </Button>
      {open && <FilterPanel id={panelId} {...props} onDone={closeToButton} />}
    </div>
  );
}

function FilterPanel({
  id,
  filters,
  setFilter,
  host,
  setHost,
  hostLoading,
  onDone,
}: SearchProps & { id: string; onDone: () => void }): ReactElement {
  const clear = (): void => {
    setFilter("technique", "");
    setFilter("from", "");
    setFilter("to", "");
    setHost("");
  };
  return (
    <div id={id} className="list-filter-panel" role="group" aria-label="Filters">
      <Field label="Technique">
        <input
          className="input"
          placeholder="T1059…"
          value={filters.technique}
          onChange={(e) => setFilter("technique", e.target.value)}
          autoFocus
        />
      </Field>
      <Field label="Host, IP or observable" hint="Shows the investigations that hold it.">
        <input className="input" value={host} onChange={(e) => setHost(e.target.value)} />
      </Field>
      {hostLoading && (
        <span
          className="spinner"
          style={{ width: 12, height: 12 }}
          role="status"
          aria-label="Looking up the observable"
        />
      )}
      <div className="list-filter-dates">
        <Field label="Opened from">
          <input
            className="input"
            type="date"
            value={filters.from}
            onChange={(e) => setFilter("from", e.target.value)}
          />
        </Field>
        <Field label="Opened to">
          <input className="input" type="date" value={filters.to} onChange={(e) => setFilter("to", e.target.value)} />
        </Field>
      </div>
      <div className="list-filter-foot">
        <Button size="sm" variant="ghost" onClick={clear}>
          Clear filters
        </Button>
        <Button size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

function FilterChips({ active }: { active: readonly ActiveFilter[] }): ReactElement {
  return (
    <ul className="list-filter-chips" aria-label="Filters in use">
      {active.map((f) => (
        <li key={f.name} className="list-filter-chip">
          <span className="muted">{f.name}:</span> <span className="mono">{f.value}</span>
          <Button
            size="sm"
            variant="ghost"
            icon={<X size={11} />}
            onClick={f.clear}
            aria-label={`Remove the ${f.name} filter`}
          />
        </li>
      ))}
    </ul>
  );
}

function StatusTabs({
  status,
  onChange,
  counts,
}: {
  status: StatusFilter;
  onChange: (s: StatusFilter) => void;
  counts: Partial<Record<StatusFilter, number>>;
}): ReactElement {
  const labels = useLabels();
  return (
    <div className="seg" role="tablist" aria-label="Status">
      {STATUS_FILTERS.map((f) => (
        <button
          key={f.value}
          className={status === f.value ? "active" : ""}
          onClick={() => onChange(f.value)}
          title={
            f.value === "under_review"
              ? `Has a TTP report with the ${labels.intel_cell || "Intel cell"} or ${labels.management || "Management"}`
              : f.title
          }
          role="tab"
          aria-selected={status === f.value}
        >
          {f.label}
          {f.value && counts[f.value] ? <span className="faint small">{counts[f.value]}</span> : null}
        </button>
      ))}
    </div>
  );
}
