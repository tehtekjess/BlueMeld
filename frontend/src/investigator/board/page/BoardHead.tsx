// The board's header: back links, number and title, status, TTP counts, adjacency, presence,
// and the board-level actions. With advanced tools hidden, Adjacent and Replay move into More.
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Network, Play } from "lucide-react";
import { api } from "@shared/api";
import { fmtTime, withArticle } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { StatusPill } from "@shared/ui/StatusPill";
import { useSubmit } from "@shared/ui/useSubmit";
import { useAdvancedTools } from "@shared/useAdvancedTools";
import type { BoardHeader, Investigation, Labels } from "@shared/types";
import type { SideTab } from "../ctx";
import type { Abilities } from "./abilities";
import { BoardMenu } from "./BoardMenu";
import { BoardTitle } from "./BoardTitle";
import type { HopEntry } from "./hops";
import type { ModalState } from "./modalState";
import { PresenceAvatars } from "./PresenceAvatars";
import { TtpCountsButton } from "./TtpCountsButton";
import type { PresenceEntry } from "./usePresence";

export interface BoardHeadProps {
  b: BoardHeader;
  invId: string;
  wsId: string;
  can: Abilities;
  /** The board the last hop came from, if any. */
  lastHop: HopEntry | undefined;
  onDetach?: (() => void) | undefined;
  onHopBack: () => void;
  presence: readonly PresenceEntry[];
  onModal: (m: ModalState) => void;
  onTab: (t: SideTab) => void;
  onReplay: () => void;
  /** Refetch the board; settles once it has reloaded. */
  changed: () => Promise<void>;
}

/** How the board started: from a hypothesis, or from a bulletin. */
function OriginBadges({ inv, labels }: { inv: Investigation; labels: Labels }): ReactElement {
  return (
    <>
      {inv.origin === "hypothesis" && <span className="badge badge-intel">hypothesis-led</span>}
      {inv.bulletin_id && (
        <span className="badge badge-info">from {withArticle((labels.bulletin || "bulletin").toLowerCase())}</span>
      )}
    </>
  );
}

/** "Legal hold" while the board is on hold, saying who placed it and when when that is known. */
function LegalHoldBadge({ b }: { b: BoardHeader }): ReactElement | null {
  if (!b.investigation.legal_hold) return null;
  const placed = b.legal_hold_placed;
  const by = placed?.by_name ? ` by ${placed.by_name}` : "";
  const at = placed?.at ? `, ${fmtTime(placed.at)}` : "";
  return (
    <span
      className="badge badge-warn"
      title={`On legal hold${by}${at}: retention keeps this board, and its evidence can't be tombstoned`}
    >
      legal hold
    </span>
  );
}

function HopBack({ hop, onBack }: { hop: HopEntry | undefined; onBack: () => void }): ReactElement | null {
  if (!hop) return null;
  return (
    <button type="button" className="hop-back" onClick={onBack} title="Back to the board you hopped from (Alt+←)">
      ← #{hop.number} <span className="ellipsis">{hop.title}</span>
    </button>
  );
}

/** "Open this draft": busy until the board has reloaded open, so a second click sends nothing again. */
function OpenDraftButton({ invId, changed }: { invId: string; changed: () => Promise<void> }): ReactElement {
  const open = useSubmit(async () => {
    await api.patch(`/investigations/${invId}`, { status: "open" });
    await changed();
  });
  return (
    <Button size="sm" variant="primary" busy={open.busy} onClick={() => void open.submit()}>
      Open this draft
    </Button>
  );
}

/** Rename the board (BoardTitle sends no blank or unchanged title). Settles once the board has reloaded.
 * A refused rename reloads the board too (it may have been closed meanwhile), and rejects for the title
 * box to show, open with the typed text. */
async function saveTitle({
  invId,
  title,
  value,
  changed,
}: {
  invId: string;
  title: string;
  value: string;
  changed: () => Promise<void>;
}): Promise<void> {
  if (!value.trim() || value === title) return;
  try {
    await api.patch(`/investigations/${invId}`, { title: value });
  } catch (e) {
    void changed();
    throw e;
  }
  await changed();
}

export function BoardHead({
  b,
  invId,
  wsId,
  can,
  lastHop,
  onHopBack,
  presence,
  onModal,
  onTab,
  onReplay,
  onDetach,
  changed,
}: BoardHeadProps): ReactElement {
  const inv = b.investigation;
  const advanced = useAdvancedTools();
  return (
    <header className="board-head">
      <Link to={`/w/${wsId}`} className="btn btn-ghost btn-sm" aria-label="Back to the list">
        <ArrowLeft size={15} />
      </Link>
      <HopBack hop={lastHop} onBack={onHopBack} />
      <span className="mono muted">#{inv.number}</span>
      <BoardTitle
        title={inv.title}
        editable={can.edit}
        onSave={(value) => saveTitle({ invId, title: inv.title, value, changed })}
      />
      <StatusPill status={inv.status} />
      <LegalHoldBadge b={b} />
      <OriginBadges inv={inv} labels={b.labels} />
      <TtpCountsButton counts={b.ttp_counts} onClick={() => onTab("ttp")} />
      {advanced && can.adjacency && (
        <Button
          size="sm"
          variant={b.adjacent_count ? "default" : "ghost"}
          icon={<Network size={14} />}
          onClick={() => onModal({ t: "adjacent" })}
          title="Boards sharing a system or observable (N)"
        >
          Adjacent ({b.adjacent_count})
        </Button>
      )}
      <span className="spacer" />
      <PresenceAvatars members={b.members} people={presence} />
      {inv.raw_status === "draft" && b.permissions.team && b.permissions.can_edit && (
        <OpenDraftButton invId={invId} changed={changed} />
      )}
      {advanced && (
        <Button size="sm" icon={<Play size={14} />} onClick={onReplay} title="Draft replay of this board's events (P)">
          Replay
        </Button>
      )}
      <BoardMenu
        perms={b.permissions}
        held={!!inv.legal_hold}
        folded={advanced ? null : { adjacentCount: can.adjacency ? b.adjacent_count : null, onReplay }}
        onModal={onModal}
        onDetach={onDetach}
      />
    </header>
  );
}
