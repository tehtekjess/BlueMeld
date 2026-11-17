// A card's "…" menu: select for a TTP report, pin, promote, ask Gold, edit, a query's search details, delete,
// tombstone.
import type { ReactElement } from "react";
import {
  CheckSquare,
  LifeBuoy,
  MoreHorizontal,
  Pencil,
  Clock,
  Pin,
  PinOff,
  ShieldCheck,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { KeyHint } from "@shared/ui/KeyHint";
import { Menu } from "@shared/ui/Menu";
import type { Card, Permissions } from "@shared/types";
import type { CardRules } from "../ctx";

/** Card kinds their author may edit in place (not evidence). */
const EDITABLE_KINDS: readonly string[] = ["note", "excerpt", "hypothesis", "query", "check"];
/** The kinds of card the team writes: a lead may delete one a team member wrote (never another cell's,
 * an integration's, the coach's or BlueMeld's). */
const TEAM_KINDS: readonly string[] = ["note", "excerpt", "query", "image", "file", "event", "hypothesis", "check"];

export interface CardMenuProps {
  card: Card;
  rules: CardRules;
  perms: Permissions;
  /** The signed-in user wrote the card. */
  mine: boolean;
  /** The card is picked for a TTP report. */
  picked: boolean;
  goldLabel: string;
  onToggleSelect: () => void;
  onAskGold: () => void;
  onEdit: () => void;
  onTombstone: () => void;
  /** A query card's search details: its time span and link. */
  onSearch: () => void;
  /** Run a card request; the stream reports the outcome. */
  run: (fn: () => Promise<unknown>, done?: string) => void;
}

/** A team member wrote the card (an investigator or a lead, as the stream labels the author). */
function teamWrote(card: Card): boolean {
  return TEAM_KINDS.includes(card.kind) && card.author_role === "investigator";
}

interface MenuFlags {
  edit: boolean;
  search: boolean;
  del: boolean;
  tombstone: boolean;
}

/** The items beyond `cardRules`: editing is the author's (a query's search details too, evidence or not),
 * deleting the author's (and a lead's, for any card a team member wrote), and only evidence can be tombstoned. */
function menuFlags({ card, perms, mine }: Pick<CardMenuProps, "card" | "perms" | "mine">): MenuFlags {
  const evidence = card.evidence;
  return {
    edit: mine && !evidence && EDITABLE_KINDS.includes(card.kind),
    search: mine && card.kind === "query",
    del: (mine || (perms.lead && teamWrote(card))) && !evidence && card.kind !== "event",
    tombstone: !!evidence && perms.can_tombstone && !evidence.tombstoned,
  };
}

function SelectItem({ picked, onClick }: { picked: boolean; onClick: () => void }): ReactElement {
  return (
    <button onClick={onClick}>
      {picked ? <CheckSquare size={14} /> : <Square size={14} />} {picked ? "Unselect" : "Select for a TTP report"}{" "}
      <KeyHint k="X" />
    </button>
  );
}

function PinItem({ pinned, onClick }: { pinned: boolean; onClick: () => void }): ReactElement {
  return (
    <button onClick={onClick}>
      {pinned ? <PinOff size={14} /> : <Pin size={14} />} {pinned ? "Unpin" : "Pin"} <KeyHint k="T" />
    </button>
  );
}

function MenuItems({ p, close }: { p: CardMenuProps; close: () => void }): ReactElement {
  const { card, rules } = p;
  const flags = menuFlags(p);
  const then = (fn: () => void) => (): void => {
    close();
    fn();
  };
  return (
    <>
      {rules.select && <SelectItem picked={p.picked} onClick={then(p.onToggleSelect)} />}
      {rules.pin && (
        <PinItem
          pinned={card.pinned}
          onClick={then(() => p.run(() => api.patch(`/cards/${card.id}`, { pinned: !card.pinned })))}
        />
      )}
      {rules.promote && (
        <button
          onClick={then(() =>
            p.run(
              () => api.post(`/cards/${card.id}/promote-evidence`, {}),
              "Promoted to evidence: hashed and immutable",
            ),
          )}
        >
          <ShieldCheck size={14} /> Promote to evidence <KeyHint k="O" />
        </button>
      )}
      <button onClick={then(p.onAskGold)}>
        <LifeBuoy size={14} /> Ask {p.goldLabel} about this
      </button>
      {flags.edit && (
        <button onClick={then(p.onEdit)}>
          <Pencil size={14} /> Edit
        </button>
      )}
      {flags.search && (
        <button onClick={then(p.onSearch)}>
          <Clock size={14} /> Search details…
        </button>
      )}
      {flags.del && (
        <button onClick={then(() => p.run(() => api.del(`/cards/${card.id}`)))}>
          <Trash2 size={14} /> Delete card
        </button>
      )}
      {flags.tombstone && (
        <button onClick={then(p.onTombstone)}>
          <XCircle size={14} /> Tombstone evidence…
        </button>
      )}
    </>
  );
}

export function CardMenu(props: CardMenuProps): ReactElement {
  return (
    <Menu
      align="right"
      trigger={(open) => (
        <Button size="sm" variant="ghost" icon={<MoreHorizontal size={14} />} onClick={open} aria-label="More" />
      )}
    >
      {(close) => <MenuItems p={props} close={close} />}
    </Menu>
  );
}
