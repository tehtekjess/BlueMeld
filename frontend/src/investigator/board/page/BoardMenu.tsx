// The header's "More" menu: link, consolidate, close, reopen, legal hold, keyboard help, and the person's
// Show advanced tools switch. With advanced tools hidden it also holds the header's Adjacent and Replay.
import type { ReactElement } from "react";
import {
  AppWindow,
  Gavel,
  GitMerge,
  Keyboard,
  Link2,
  MoreHorizontal,
  Network,
  Play,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { AdvancedToolsSwitch } from "@shared/AdvancedToolsSwitch";
import { Button } from "@shared/ui/Button";
import { Menu } from "@shared/ui/Menu";
import type { Permissions } from "@shared/types";
import type { ModalState } from "./modalState";

/** The header's tools the simpler view folds into More. */
export interface FoldedTools {
  /** The adjacent boards' count, or null when the caller may not list them. */
  adjacentCount: number | null;
  onReplay: () => void;
}

export interface BoardMenuProps {
  perms: Permissions;
  /** The board is on legal hold. */
  held: boolean;
  /** The header's tools folded in here (advanced tools hidden), or null when the header shows them. */
  folded: FoldedTools | null;
  onModal: (m: ModalState) => void;
  /** Open the side pane in a window of its own; none while it is in one. */
  onDetach?: (() => void) | undefined;
}

interface MenuItemsProps {
  perms: Permissions;
  held: boolean;
  pick: (m: ModalState) => () => void;
}

/** Adjacent and Replay, as the header shows them when advanced tools are on. */
function FoldedItems({
  folded,
  pick,
  close,
}: {
  folded: FoldedTools;
  pick: MenuItemsProps["pick"];
  close: () => void;
}) {
  return (
    <>
      {folded.adjacentCount !== null && (
        <button onClick={pick({ t: "adjacent" })}>
          <Network size={14} /> Adjacent boards ({folded.adjacentCount})
        </button>
      )}
      <button
        onClick={() => {
          close();
          folded.onReplay();
        }}
      >
        <Play size={14} /> Replay
      </button>
    </>
  );
}

function MenuItems({ perms, held, pick }: MenuItemsProps): ReactElement {
  return (
    <>
      {perms.can_link && (
        <button onClick={pick({ t: "link" })}>
          <Link2 size={14} /> Link investigation
        </button>
      )}
      {perms.can_merge && (
        <button onClick={pick({ t: "adjacent" })}>
          <GitMerge size={14} /> Consolidate with an adjacent board…
        </button>
      )}
      {perms.can_close && (
        <button onClick={pick({ t: "close" })}>
          <XCircle size={14} /> Close
        </button>
      )}
      {perms.can_reopen && (
        <button onClick={pick({ t: "reopen" })}>
          <RotateCcw size={14} /> Reopen
        </button>
      )}
      {perms.can_legal_hold && (
        <button onClick={pick({ t: "legalHold", on: !held })}>
          <Gavel size={14} /> {held ? "Lift the legal hold…" : "Place on legal hold…"}
        </button>
      )}
      <button onClick={pick({ t: "help" })}>
        <Keyboard size={14} /> Keyboard shortcuts
      </button>
    </>
  );
}

export function BoardMenu({ perms, held, folded, onModal, onDetach }: BoardMenuProps): ReactElement {
  return (
    <Menu
      align="right"
      trigger={(open) => <Button size="sm" icon={<MoreHorizontal size={15} />} onClick={open} aria-label="More" />}
    >
      {(close) => {
        const pick = (m: ModalState) => (): void => {
          close();
          onModal(m);
        };
        return (
          <>
            {folded && <FoldedItems folded={folded} pick={pick} close={close} />}
            <MenuItems perms={perms} held={held} pick={pick} />
            {onDetach && (
              <button
                onClick={() => {
                  close();
                  onDetach();
                }}
              >
                <AppWindow size={14} /> Open the details in their own window
              </button>
            )}
            <hr />
            <AdvancedToolsSwitch />
          </>
        );
      }}
    </Menu>
  );
}
