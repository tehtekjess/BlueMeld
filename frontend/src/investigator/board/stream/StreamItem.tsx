// One card in the stream, with its header buttons, its anchor, presence, and the in-place editor.
import type { MouseEvent, ReactElement, ReactNode } from "react";
import { CardView } from "@shared/board/CardView";
import { metaSuggestion } from "@shared/board/cardMeta";
import { TtpKey } from "@shared/ttp/TtpKey";
import { Avatar } from "@shared/ui/Avatar";
import { cx } from "@shared/ui/cx";
import type { Card, Chip } from "@shared/types";
import { cardRules } from "../ctx";
import { cardActions, type CardActionEnv } from "./cardActions";
import { CardEditor } from "./CardEditor";
import { SuggestionActions } from "./SuggestionActions";
import type { StreamLookups } from "./useStreamLookups";

/** Someone on the board, as the stream shows them. */
export interface Viewer {
  user_id: string;
  name: string;
}

export interface StreamItemProps {
  card: Card;
  env: CardActionEnv;
  lookups: StreamLookups;
  selected: boolean;
  /** The others editing this card. */
  others: readonly Viewer[];
  editing: boolean;
  onEditDone: () => void;
  onSelect: (id: string) => void;
  onChip: (card: Card, chip: Chip, anchor: HTMLElement) => void;
  /** How to tag a value, after the card's untagged chips (see `useChipHint`). */
  chipHint?: ReactNode;
}

/** The header's anchor: the card's TTP report, or "selected" when it is picked for one. */
function Anchor({ card, env, lookups }: Pick<StreamItemProps, "card" | "env" | "lookups">): ReactElement | null {
  const ttpId = card.ttp_report_id;
  if (ttpId) return <TtpKey k={lookups.ttps.get(ttpId)?.key || "TTP"} onClick={() => env.b.openTtp(ttpId)} />;
  return env.picked.has(card.id) ? <span className="badge badge-accent">selected</span> : null;
}

function Others({ others }: { others: readonly Viewer[] }): ReactElement | null {
  if (!others.length) return null;
  return (
    <span className="row" style={{ gap: 2 }} title={`${others.map((w) => w.name).join(", ")} here`}>
      {others.map((w) => (
        <Avatar key={w.user_id} id={w.user_id} name={w.name} size={18} />
      ))}
    </span>
  );
}

/** A Management suggestion still open on this card: its apply / decline controls. */
function SuggestionFooter({ card, lookups }: Pick<StreamItemProps, "card" | "lookups">): ReactElement | null {
  const sug = card.kind === "management" ? metaSuggestion(card.meta) : undefined;
  if (sug?.status !== "open") return null;
  return <SuggestionActions card={card} ttp={lookups.ttps.get(sug.ttp_report_id)} ttpReports={lookups.ttpReports} />;
}

export function StreamItem(props: StreamItemProps): ReactElement {
  const { card: c, env, lookups } = props;
  const onClick = (e: MouseEvent): void => {
    if ((e.ctrlKey || e.metaKey) && cardRules(env.b, c).select) {
      e.preventDefault();
      env.b.toggleCard(c.id);
      return;
    }
    props.onSelect(c.id);
  };
  return (
    <div onClick={onClick} className={cx("stream-item", env.picked.has(c.id) && "picked")}>
      <CardView
        card={c}
        labels={env.b.labels}
        event={c.event_id ? lookups.events.get(c.event_id) : null}
        onBoard={lookups.values}
        onChip={(chip, anchor) => props.onChip(c, chip, anchor)}
        chipsDisabled={!env.edit}
        chipHint={props.chipHint}
        actions={cardActions(env, c)}
        anchor={<Anchor card={c} env={env} lookups={lookups} />}
        footer={<SuggestionFooter card={c} lookups={lookups} />}
        replyTo={c.reply_to_id ? (lookups.cards.get(c.reply_to_id) ?? null) : null}
        selected={props.selected}
        presence={<Others others={props.others} />}
        editing={props.editing ? <CardEditor card={c} onDone={props.onEditDone} /> : undefined}
        coachLinks={c.kind === "coach" ? { ...lookups.coach, open: env.b.reveal } : undefined}
      />
    </div>
  );
}
