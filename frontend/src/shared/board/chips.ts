// Observable chips on a card: the values the classifier found in its text, and the tagged ones.
import type { Chip } from "../types";
import { obsLabel } from "../observables/labels";
import { cx } from "../ui/cx";

/** A click on a chip: the chip and the element to anchor the tag menu to. */
export type ChipHandler = (c: Chip, anchor: HTMLElement) => void;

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
