// A card's text with its observable chips highlighted.
import { Fragment, type ReactElement, type ReactNode } from "react";
import type { Chip } from "../types";
import { cx } from "../ui/cx";
import { chipTitle, iocClass, type ChipHandler } from "./chips";

export interface ChipTextProps {
  text: string;
  chips: Chip[];
  onChip?: ChipHandler;
  /** Monospaced, keeping the text's layout (an excerpt or a query). */
  mono?: boolean;
}

/** The chips that fit in the text, in reading order (an outer span before the spans inside it). */
function placedChips(text: string, chips: readonly Chip[]): Chip[] {
  return chips
    .filter((c) => c.end <= text.length && c.start < c.end)
    .sort((a, b) => a.start - b.start || b.end - a.end);
}

function ChipMark({ text, c, onChip }: { text: string; c: Chip; onChip?: ChipHandler }): ReactElement {
  return (
    <mark
      className={cx("hl", `hl-${c.type}`, c.confirmed && "confirmed", c.source === "manual" && "manual", iocClass(c))}
      title={chipTitle(c)}
      data-start={c.start}
      data-end={c.end}
      onClick={
        onChip
          ? (e) => {
              e.stopPropagation();
              onChip(c, e.currentTarget);
            }
          : undefined
      }
    >
      {text.slice(c.start, c.end)}
    </mark>
  );
}

/** The text cut into plain runs and chip spans; a chip that overlaps the one before it is left out. */
function textParts(text: string, chips: readonly Chip[], onChip?: ChipHandler): ReactNode[] {
  const parts: ReactNode[] = [];
  let pos = 0;
  placedChips(text, chips).forEach((c, i) => {
    if (c.start < pos) return;
    if (c.start > pos) parts.push(<Fragment key={`t${i}`}>{text.slice(pos, c.start)}</Fragment>);
    parts.push(<ChipMark key={`c${i}`} text={text} c={c} onChip={onChip} />);
    pos = c.end;
  });
  if (pos < text.length) parts.push(<Fragment key="end">{text.slice(pos)}</Fragment>);
  return parts;
}

/** Card body with observable spans highlighted. Chip offsets refer to `text`. Clicking a span
 * opens the tag menu (confirm, or correct the type): the same gesture as tagging a selection. */
export function ChipText({ text, chips, onChip, mono }: ChipTextProps): ReactElement {
  const parts = textParts(text, chips, onChip);
  return mono ? <pre className="card-pre">{parts}</pre> : <div className="card-text">{parts}</div>;
}
