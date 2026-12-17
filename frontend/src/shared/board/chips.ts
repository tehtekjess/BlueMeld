// Observable chips on a card: the values the classifier found in its text, and the tagged ones.
import type { Card, Chip, TimelineEvent } from "../types";
import { obsLabel } from "../observables/labels";
import { cx } from "../ui/cx";

/** A click on a chip: the chip and the element to anchor the tag menu to. */
export type ChipHandler = (c: Chip, anchor: HTMLElement) => void;

/** A chip without a place in its card's text. */
const NO_SPAN = { start: 0, end: 0 } as const;

/** Whether a chip marks a place in its card's text; a value only the card's event names has none. */
export function hasSpan(c: Chip): boolean {
  return c.start < c.end;
}

/** The chips a card's row shows: the values in its text, then, on an event card, the others its event names. The team
 * tags an event's values with it; one taken off the board since (not in `onBoard`, when the view knows what is) can be
 * tagged again. */
export function cardChips(card: Card, event: TimelineEvent | null, onBoard?: ReadonlySet<string>): Chip[] {
  const shown = new Set(card.chips.map((c) => `${c.type}:${c.value}`));
  const others = (event?.observables ?? []).filter((o) => !shown.has(`${o.type}:${o.value}`));
  return [
    ...card.chips,
    ...others.map((o): Chip => {
      const confirmed = onBoard?.has(o.observable_id) ?? true;
      return {
        type: o.type,
        subtype: o.subtype,
        value: o.value,
        ...NO_SPAN,
        source: "manual",
        confirmed,
        observable_id: confirmed ? o.observable_id : null,
        ioc: confirmed ? o.ioc : null,
      };
    }),
  ];
}

const IOC_NOTE: Readonly<Record<string, string>> = { yes: " · IOC", candidate: " · IOC candidate" };

/** The tooltip of a chip: its type and value, its IOC state, and "click to tag" until tagged. */
export function chipTitle(c: Chip): string {
  const ioc = c.ioc ? (IOC_NOTE[c.ioc] ?? "") : "";
  return `${obsLabel(c.type, c.subtype)}: ${c.value}${ioc}${c.confirmed ? "" : " (click to tag)"}`;
}

/** The IOC classes a chip carries ("ioc", "ioc-candidate"). */
export function iocClass(c: Pick<Chip, "ioc">): string {
  return cx(c.ioc === "yes" && "ioc", c.ioc === "candidate" && "ioc-candidate");
}
