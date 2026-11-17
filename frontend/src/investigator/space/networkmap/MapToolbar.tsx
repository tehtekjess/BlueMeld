import type { ReactElement, RefObject } from "react";
import { ChevronsDownUp, ChevronsUpDown, Copy, Plus, RotateCcw, Search } from "lucide-react";
import { Button } from "@shared/ui/Button";
import type { ActorCount, MapLayers } from "./mapState";

/** The toolbar's control for every subnet at once. */
export interface CollapseAll {
  /** Any subnet is collapsed: the control expands them all; else it collapses them all. */
  anyCollapsed: boolean;
  /** The map has subnets to collapse. */
  hasSubnets: boolean;
  onToggleAll: () => void;
}

interface MapToolbarProps {
  search: string;
  setSearch: (v: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  layers: MapLayers;
  setLayers: (l: MapLayers) => void;
  /** How many events lines there are. */
  eventLines: number;
  actors: readonly ActorCount[];
  actor: string;
  setActor: (id: string) => void;
  collapseAll: CollapseAll;
  onFindDuplicates: () => void;
  onNewSystem: () => void;
  /** The whole map's reset, for a lead only (none: the button is not shown). */
  onResetLayout: (() => void) | null;
}

function LayerSwitches({
  layers,
  setLayers,
  eventLines,
}: Pick<MapToolbarProps, "layers" | "setLayers" | "eventLines">): ReactElement {
  return (
    <div className="nmv-layers" role="group" aria-label="Layers">
      <label className="check" title="TTP reports: source to target, coloured by threat actor; drafts dashed">
        <input type="checkbox" checked={layers.ttp} onChange={(e) => setLayers({ ...layers, ttp: e.target.checked })} />{" "}
        TTP reports
      </label>
      <label className="check" title="Every event with a source and a target, including work in progress">
        <input
          type="checkbox"
          checked={layers.events}
          onChange={(e) => setLayers({ ...layers, events: e.target.checked })}
        />{" "}
        Events{eventLines ? <span className="faint small"> {eventLines}</span> : null}
      </label>
    </div>
  );
}

function CollapseButton({ anyCollapsed, hasSubnets, onToggleAll }: CollapseAll): ReactElement {
  return (
    <Button
      size="sm"
      icon={anyCollapsed ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
      onClick={onToggleAll}
      disabled={!hasSubnets}
      title={anyCollapsed ? "Draw every subnet's systems again" : "Draw each subnet as one summary of its systems"}
    >
      {anyCollapsed ? "Expand subnets" : "Collapse subnets"}
    </Button>
  );
}

/** The bar over the map: find, line layers, actor filter, collapsing subnets, duplicates, a new system, and (for a
 * lead) the whole map's reset. */
export function MapToolbar({
  search,
  setSearch,
  searchRef,
  actors,
  actor,
  setActor,
  layers,
  collapseAll,
  onFindDuplicates,
  onNewSystem,
  onResetLayout,
  ...switches
}: MapToolbarProps): ReactElement {
  return (
    <div className="nmv-toolbar">
      <div className="search-box">
        <Search size={14} />
        <input
          ref={searchRef}
          className="input"
          placeholder="Find a system, address, or role"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <LayerSwitches layers={layers} {...switches} />
      {actors.length > 0 && (
        <select
          className="select nmv-actor"
          value={actor}
          onChange={(e) => setActor(e.target.value)}
          aria-label="Threat actor"
          disabled={!layers.ttp}
        >
          <option value="">Every actor</option>
          {actors.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.n})
            </option>
          ))}
        </select>
      )}
      <CollapseButton {...collapseAll} />
      <Button size="sm" icon={<Copy size={14} />} onClick={onFindDuplicates} title="Systems that look like one machine">
        Find duplicates
      </Button>
      <Button size="sm" icon={<Plus size={14} />} onClick={onNewSystem}>
        System
      </Button>
      {onResetLayout && (
        <Button
          size="sm"
          icon={<RotateCcw size={14} />}
          onClick={onResetLayout}
          title="Reset the whole map to the automatic layout (leads only)"
        >
          Layout
        </Button>
      )}
    </div>
  );
}
