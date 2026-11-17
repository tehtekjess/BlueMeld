// The COP import dialog's filters (layer, subnet, zone) and how many rows are picked.
import type { ReactElement } from "react";
import { LAYER_LABEL } from "./importLabels";
import type { ImportPicks } from "./useImportPicks";

/** A filter menu; "" is every value. */
function FilterSelect({
  label,
  every,
  value,
  options,
  optionLabel,
  onChange,
}: {
  label: string;
  every: string;
  value: string;
  options: string[];
  optionLabel?: (v: string) => string;
  onChange: (v: string) => void;
}): ReactElement {
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{every}</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {optionLabel ? optionLabel(o) : o}
        </option>
      ))}
    </select>
  );
}

/** Narrow the diff to one layer, subnet, or zone; only the rows shown are imported. */
export function ImportFilterBar({ picks }: { picks: ImportPicks }): ReactElement {
  const { facets, filters, setFilter, toImport, hiddenPicked } = picks;
  return (
    <div className="row-wrap cop-filters">
      {facets.layers.length > 1 && (
        <FilterSelect
          label="Layer"
          every="Every layer"
          value={filters.layer}
          options={facets.layers}
          optionLabel={(l) => LAYER_LABEL[l] || l}
          onChange={(v) => setFilter("layer", v)}
        />
      )}
      {facets.subnets.length > 0 && (
        <FilterSelect
          label="Subnet"
          every="Every subnet"
          value={filters.subnet}
          options={facets.subnets}
          onChange={(v) => setFilter("subnet", v)}
        />
      )}
      {facets.zones.length > 0 && (
        <FilterSelect
          label="Zone"
          every="Every zone"
          value={filters.zone}
          options={facets.zones}
          onChange={(v) => setFilter("zone", v)}
        />
      )}
      <span className="muted small">
        {toImport.length} picked
        {hiddenPicked > 0 && ` (${hiddenPicked} more hidden by the filters; only the rows shown are imported)`}
      </span>
    </div>
  );
}
