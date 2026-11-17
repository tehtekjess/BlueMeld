// The values the Intel cell decided are not IOCs, to warn about an indicator typed into a bulletin
// that matches one. A warning only: the cell may still release it.
import { normalize } from "@shared/observables/classify";
import type { IocRow } from "../iocs/data";
import type { Indicator } from "./form";

/** The Intel cell's "not an IOC" decisions, by type and stored (normalized) value. */
export type NotIocIndex = ReadonlyMap<string, IocRow>;

const keyOf = (type: string, value: string): string => `${type}\u0000${value}`;

/** Index the rejected observables the Intel cell decided on (a team's unflag is no decision). */
export function notIocIndex(rows: readonly IocRow[]): NotIocIndex {
  return new Map(
    rows.filter((o) => o.ioc === "no" && o.ioc_by_role === "intel").map((o) => [keyOf(o.type, o.value), o]),
  );
}

/** The Intel cell's decision that this indicator is not an IOC, if it made one: the value is compared in its
 * type's stored form, as the backend keeps it (so "EVIL.example." matches "evil.example"). */
export function notIocDecision(index: NotIocIndex, ind: Indicator): IocRow | undefined {
  if (!ind.value.trim()) return undefined;
  return index.get(keyOf(ind.type, normalize(ind.type, ind.value)));
}
