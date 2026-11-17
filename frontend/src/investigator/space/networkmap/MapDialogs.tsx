import type { ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import type { TileRef } from "@shared/map/NetworkCanvas";
import type { ClickedLine } from "@shared/map/NetworkCanvas";
import type { Investigation, MapNode } from "@shared/types";
import { Confirm } from "@shared/ui/Confirm";
import { Modal } from "@shared/ui/Modal";
import { qk } from "../../data";
import { useSystemPanel } from "../../systems/context";
import { MergeDialog } from "../../systems/MergeDialog";
import { MergeSuggestionList } from "../../systems/MergeSuggestionList";
import { EventLineInvestigations } from "./EventLineInvestigations";

/** Which of the map's dialogs is open, and how to close each. */
export interface MapDialogState {
  dupes: boolean;
  setDupes: (on: boolean) => void;
  merging: MapNode[] | null;
  setMerging: (nodes: MapNode[] | null) => void;
  eventLine: ClickedLine | null;
  setEventLine: (l: ClickedLine | null) => void;
  /** The whole map's reset (a lead's). */
  resetting: boolean;
  setResetting: (on: boolean) => void;
  /** One subnet tile's reset (anyone's). */
  resettingTile: TileRef | null;
  setResettingTile: (tile: TileRef | null) => void;
}

interface MapDialogsProps {
  wsId: string;
  dialogs: MapDialogState;
  invs: readonly Investigation[];
  nodes: ReadonlyMap<string, MapNode>;
  /** After a merge: clear the selection. */
  onMerged: () => void;
}

/** The organization's word for a workspace, in lower case. */
function useWorkspaceWord(): string {
  return (useLabels().workspace || "workspace").toLowerCase();
}

/** Putting one subnet's systems (`tile`), or every system, back in the automatic layout for everyone, after asking. */
function ResetLayout({
  wsId,
  tile,
  onClose,
}: {
  wsId: string;
  tile: TileRef | null;
  onClose: () => void;
}): ReactElement {
  const qc = useQueryClient();
  const workspace = useWorkspaceWord();
  const body = tile
    ? `The systems of ${tile.label || "this subnet"} go back to the automatic layout for everyone in this ${workspace}. The rest of the map stays as it is.`
    : `Every system goes back to the automatic layout (red, grey, blue by subnet) for everyone in this ${workspace}, and every arrangement people made is lost.`;
  return (
    <Confirm
      title={tile ? "Reset this subnet?" : "Reset the whole map?"}
      body={body}
      confirmLabel="Reset"
      onConfirm={async () => {
        await api.post(`/workspaces/${wsId}/map/reset-positions`, tile ? { subnet_id: tile.subnetId } : undefined);
        void qc.invalidateQueries({ queryKey: qk.map(wsId) });
      }}
      onClose={onClose}
    />
  );
}

/** The map's dialogs: possible duplicates, merging the selection, an events line's boards, and resetting the layout
 * (one subnet's, or the whole map's). */
export function MapDialogs({ wsId, dialogs, invs, nodes, onMerged }: MapDialogsProps): ReactElement {
  const panel = useSystemPanel();
  const { dupes, merging, eventLine, resetting, resettingTile } = dialogs;
  return (
    <>
      {dupes && (
        <Modal title="Possible duplicates" onClose={() => dialogs.setDupes(false)} wide>
          <MergeSuggestionList
            wsId={wsId}
            onOpen={(id) => {
              dialogs.setDupes(false);
              panel.open(id);
            }}
          />
        </Modal>
      )}
      {merging && (
        <MergeDialog
          wsId={wsId}
          systems={merging.map((n) => ({ id: n.id, label: n.label, band: n.band }))}
          onClose={() => dialogs.setMerging(null)}
          onMerged={onMerged}
        />
      )}
      {eventLine && (
        <EventLineInvestigations
          wsId={wsId}
          line={eventLine}
          invs={invs}
          nodes={nodes}
          onClose={() => dialogs.setEventLine(null)}
        />
      )}
      {resetting && <ResetLayout wsId={wsId} tile={null} onClose={() => dialogs.setResetting(false)} />}
      {resettingTile && <ResetLayout wsId={wsId} tile={resettingTile} onClose={() => dialogs.setResettingTile(null)} />}
    </>
  );
}
