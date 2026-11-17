// A value's relations, one line each ("resolves to 203.0.113.44", "cdn-update.example resolves to
// it"), with a remove button for those who may remove them, and the other value as a button when
// the page can go to it.

import type { ReactElement } from "react";
import { X } from "lucide-react";
import type { ObservableRelation } from "../types";
import { relationSentence, relationWords } from "./relations";
import "./relations.css";

interface RelationListProps {
  /** The value the relations are listed on. */
  value: string;
  relations: readonly ObservableRelation[];
  /** Removes a relation; without it, no remove buttons. */
  onRemove?: (r: ObservableRelation) => void;
  /** Goes to the other value; without it (or when `canPick` says no), the value is plain text. */
  onPick?: (r: ObservableRelation) => void;
  canPick?: (r: ObservableRelation) => boolean;
  /** A removal is in flight: the buttons wait. */
  busy?: boolean;
}

/** The sentence a relation makes, read whole: "cdn-update.example resolves to 203.0.113.44". */
function sentence(value: string, r: ObservableRelation): string {
  return r.direction === "out"
    ? relationSentence(value, r.verb, r.other.value)
    : relationSentence(r.other.value, r.verb, value);
}

export function RelationList({
  value,
  relations,
  onRemove,
  onPick,
  canPick = () => true,
  busy,
}: RelationListProps): ReactElement | null {
  if (!relations.length) return null;
  return (
    <ul className="rel-list" aria-label={`How ${value} relates to other values`}>
      {relations.map((r) => {
        const { before, after } = relationWords(r);
        const other = <span className="mono">{r.other.value}</span>;
        return (
          <li key={`${r.id}${r.direction}`}>
            <span className="muted">{before}</span>
            {onPick && canPick(r) ? (
              <button type="button" className="rel-pick" onClick={() => onPick(r)}>
                {other}
              </button>
            ) : (
              other
            )}
            <span className="muted">{after}</span>
            {r.note && <span className="rel-note">{` (${r.note})`}</span>}
            {onRemove && (
              <button
                type="button"
                className="rel-remove"
                disabled={busy}
                onClick={() => onRemove(r)}
                title="Remove this link"
                aria-label={`Remove the link: ${sentence(value, r)}`}
              >
                <X size={11} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
