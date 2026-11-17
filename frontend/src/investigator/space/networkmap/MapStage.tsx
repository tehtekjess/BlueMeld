import type { ReactElement } from "react";
import { DeviceLegend } from "@shared/map/DeviceLegend";
import type { MapNode } from "@shared/types";
import { hiddenSystems } from "./mapState";
import { MapControls } from "./MapControls";
import { MapLegend } from "./MapLegend";
import { MapNotices } from "./MapNotices";
import { MapToolbar } from "./MapToolbar";
import { SelectionBar } from "./SelectionBar";
import { SystemMenu } from "./SystemMenu";
import { TileMenu } from "./TileMenu";
import type { NetworkMapState } from "./useNetworkMap";

interface MapStageProps {
  wsId: string;
  state: NetworkMapState;
  selectedNodes: MapNode[];
  /** The organization's name for Management. */
  management: string;
}

/** The right-click menu that is open: a system's, or a subnet tile's. */
function OpenMenu({ wsId, state }: Pick<MapStageProps, "wsId" | "state">): ReactElement | null {
  const { selection, panel, dialogs, collapse } = state;
  const { menu, setMenu, menuRef } = state.menu;
  if (!menu) return null;
  if (menu.kind === "tile") {
    const { tile } = menu;
    return (
      <TileMenu
        menu={menu}
        menuRef={menuRef}
        onToggle={() => {
          setMenu(null);
          collapse.toggle(tile);
        }}
        onReset={() => {
          setMenu(null);
          dialogs.setResettingTile(tile);
        }}
      />
    );
  }
  return (
    <SystemMenu
      wsId={wsId}
      menu={menu}
      menuRef={menuRef}
      isSelected={selection.selected.includes(menu.node.id)}
      onOpen={() => {
        panel.open(menu.node.id);
        setMenu(null);
      }}
      onToggleSelect={() => {
        selection.toggleSelect(menu.node.id);
        setMenu(null);
      }}
      onClose={() => setMenu(null)}
    />
  );
}

/** The map and what floats over it: notices, toolbar, zoom, the selection bar, the keys and the right-click menu. */
export function MapStage({ wsId, state, selectedNodes, management }: MapStageProps): ReactElement {
  const { map, filters, selection, dialogs, lines, actors, panel, collapse } = state;
  const nodes = map.data?.nodes ?? [];
  const hidden = hiddenSystems(nodes, { ids: state.matches, collapsed: collapse.collapsed });
  const expandHidden = (): void => {
    collapse.setCollapsed(hidden.subnets, false);
    filters.searchRef.current?.focus(); // the note and its button go; the note was about the search
  };
  const anyCollapsed = collapse.collapsed.size > 0;
  return (
    <div className="nmv-stage">
      <div className="nmv-canvas" ref={state.hostRef} />
      <MapNotices
        wsId={wsId}
        truncated={map.data?.truncated}
        empty={!nodes.length}
        hidden={{ count: hidden.count, onExpand: expandHidden }}
      />
      <MapToolbar
        {...filters}
        eventLines={lines.filter((l) => l.layer === "events").length}
        actors={actors}
        collapseAll={{
          anyCollapsed,
          hasSubnets: collapse.subnetIds.length > 0,
          onToggleAll: () => collapse.setCollapsed(collapse.subnetIds, !anyCollapsed),
        }}
        onFindDuplicates={() => dialogs.setDupes(true)}
        onNewSystem={() => panel.create()}
        onResetLayout={state.isLead ? () => dialogs.setResetting(true) : null}
      />
      <MapControls canvasRef={state.canvasRef} />
      {selection.selected.length > 0 && (
        <SelectionBar
          count={selection.selected.length}
          hidden={hiddenSystems(nodes, { ids: selection.selected, collapsed: collapse.collapsed }).count}
          onMerge={() => dialogs.setMerging(selectedNodes)}
          onClear={() => selection.setSelected([])}
        />
      )}
      <DeviceLegend nodes={nodes} />
      <MapLegend
        actors={actors}
        showActors={filters.layers.ttp && lines.some((l) => l.layer === "ttp")}
        actor={filters.actor}
        setActor={filters.setActor}
        management={management}
      />
      <OpenMenu wsId={wsId} state={state} />
    </div>
  );
}
