import { useState } from "react";
import type { TileRef } from "@shared/map/NetworkCanvas";
import type { ClickedLine } from "@shared/map/NetworkCanvas";
import type { MapNode } from "@shared/types";
import type { MapDialogState } from "./MapDialogs";

/** Which of the map's dialogs is open. */
export function useMapDialogs(): MapDialogState {
  const [dupes, setDupes] = useState(false);
  const [merging, setMerging] = useState<MapNode[] | null>(null);
  const [eventLine, setEventLine] = useState<ClickedLine | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resettingTile, setResettingTile] = useState<TileRef | null>(null);
  return {
    dupes,
    setDupes,
    merging,
    setMerging,
    eventLine,
    setEventLine,
    resetting,
    setResetting,
    resettingTile,
    setResettingTile,
  };
}
