import { useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useIsWorkspaceLead } from "@shared/auth";
import type { NetworkCanvas } from "@shared/map/NetworkCanvas";
import type { Investigation, MapData, MapLine } from "@shared/types";
import { useInvestigations, useMap, useWorkspaceTTPs } from "../../data";
import { useSystemPanel, type SystemPanelApi } from "../../systems/context";
import { useReplayNotice } from "../useReplayNotice";
import { mapCanvasHandlers } from "./mapHandlers";
import { actorsOnLines, matchingNodeIds, type ActorCount } from "./mapState";
import type { MapDialogState } from "./MapDialogs";
import { useMapCanvas } from "./useMapCanvas";
import { useMapCollapse, type MapCollapse } from "./useMapCollapse";
import { useMapDialogs } from "./useMapDialogs";
import { useMapFilters, type MapFilters } from "./useMapFilters";
import { useMapMenu, type MapMenu } from "./useMapMenu";
import { useOpenLine } from "./useOpenLine";
import { usePositionSave } from "./usePositionSave";
import { useSelectionUpkeep } from "./useSelectionUpkeep";

/** The systems selected for a merge. */
export interface MapSelection {
  selected: string[];
  setSelected: Dispatch<SetStateAction<string[]>>;
  toggleSelect: (id: string) => void;
}

/** Everything the network map view shows and changes. */
export interface NetworkMapState {
  map: UseQueryResult<MapData>;
  invs: UseQueryResult<Investigation[]>;
  panel: SystemPanelApi;
  hostRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<NetworkCanvas | null>;
  filters: MapFilters;
  selection: MapSelection;
  replay: boolean;
  setReplay: (on: boolean) => void;
  dialogs: MapDialogState;
  menu: MapMenu;
  lines: MapLine[];
  actors: ActorCount[];
  collapse: MapCollapse;
  /** The systems the search finds; none while there is no search. */
  matches: readonly string[];
  /** A lead of this workspace: only a lead resets the whole map. */
  isLead: boolean;
}

/** The systems whose name, identifiers or role contain the search; none for an empty search. */
function useMatches(data: MapData | undefined, search: string): readonly string[] {
  return useMemo(() => {
    const s = search.trim().toLowerCase();
    return s && data ? matchingNodeIds(data.nodes, s) : [];
  }, [data, search]);
}

/** The systems selected for a merge, and how to pick them. */
function useMapSelection(): MapSelection {
  const [selected, setSelected] = useState<string[]>([]);
  const toggleSelect = (id: string): void =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  return { selected, setSelected, toggleSelect };
}

/** The network map view's data, state and canvas. `onReplayChange` hears when the replay opens and closes. */
export function useNetworkMap(wsId: string, onReplayChange: ((open: boolean) => void) | undefined): NetworkMapState {
  const map = useMap(wsId, "ttp,events");
  const ttps = useWorkspaceTTPs(wsId);
  const invs = useInvestigations(wsId);
  const panel = useSystemPanel();
  const isLead = useIsWorkspaceLead(wsId);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const filters = useMapFilters();
  const selection = useMapSelection();
  const [replay, setReplay] = useState(false);
  const dialogs = useMapDialogs();
  // the space's view keys stay off while a replay is open (they would unmount it)
  useReplayNotice(replay, onReplayChange);
  const menu = useMapMenu();
  const collapse = useMapCollapse(wsId, map.data?.nodes);
  const matches = useMatches(map.data, filters.search);
  const openLine = useOpenLine(wsId, { ttps: ttps.data, onEventLine: dialogs.setEventLine });
  const lines = useMemo(() => map.data?.lines ?? [], [map.data?.lines]);
  const actors = useMemo(() => actorsOnLines(lines), [lines]);
  const positions = usePositionSave(wsId);
  const handlers = mapCanvasHandlers({
    hostRef,
    setMenu: menu.setMenu,
    toggleSelect: selection.toggleSelect,
    openSystem: panel.open,
    openLine,
    savePositions: positions.save,
    toggleTile: collapse.toggle,
  });
  const canvasRef = useMapCanvas({
    hostRef,
    isSuccess: map.isSuccess,
    replay,
    redraws: positions.redraws,
    data: map.data,
    lines,
    layers: filters.layers,
    actor: filters.actor,
    selected: selection.selected,
    matches,
    collapsed: collapse.collapsed,
    handlers,
  });
  useSelectionUpkeep(map.data, selection.selected, selection.setSelected);
  const view = { map, invs, panel, hostRef, canvasRef, filters, selection, replay, setReplay, dialogs, menu };
  return { ...view, lines, actors, collapse, matches, isLead };
}
