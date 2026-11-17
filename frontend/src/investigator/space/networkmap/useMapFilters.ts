import { useRef, useState, type RefObject } from "react";
import { loadLayers, type MapLayers } from "./mapState";

/** What the map shows: the search, the line layers, and one threat actor's lines. */
export interface MapFilters {
  search: string;
  setSearch: (v: string) => void;
  /** The search box, to put the focus back in. */
  searchRef: RefObject<HTMLInputElement | null>;
  layers: MapLayers;
  setLayers: (l: MapLayers) => void;
  /** Only this threat actor's lines; empty for every actor. */
  actor: string;
  setActor: (id: string) => void;
}

/** The map's filters; the layers start as the viewer left them in this browser. */
export function useMapFilters(): MapFilters {
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [layers, setLayers] = useState(loadLayers);
  const [actor, setActor] = useState("");
  return { search, setSearch, searchRef, layers, setLayers, actor, setActor };
}
