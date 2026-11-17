// A board's checks as a list: what came of each, what was looked for, and where. The board's Summary tab and
// Management's live view show it.
import type { ReactElement } from "react";
import type { Card, CheckMeta } from "../types";
import { checkWhere } from "./checks";
import { CheckOutcomeBadge } from "./CheckOutcomeBadge";
import "./checks.css";

export interface CheckListProps {
  checks: readonly { card: Card; check: CheckMeta }[];
  /** Show the check's card (in the stream); the text is plain without it. */
  onPick?: (cardId: string) => void;
}

function What({ card, onPick }: { card: Card; onPick?: (cardId: string) => void }): ReactElement {
  if (!onPick) return <span className="check-what">{card.body}</span>;
  return (
    <button className="linklike check-what" onClick={() => onPick(card.id)} title="Show the check in the stream">
      {card.body}
    </button>
  );
}

export function CheckList({ checks, onPick }: CheckListProps): ReactElement {
  return (
    <ul className="check-list" aria-label="Checks">
      {checks.map(({ card, check }) => (
        <li key={card.id} className="check-row">
          <CheckOutcomeBadge check={check} />
          <div className="check-row-main">
            <What card={card} onPick={onPick} />
            <div className="muted tiny">{checkWhere(check, { platform: true })}</div>
            {check.reason_text && <div className="muted tiny">{check.reason_text}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}
