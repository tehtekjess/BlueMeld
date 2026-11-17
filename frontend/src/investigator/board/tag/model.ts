// The tag menu's rows and the pure rules behind them.
import type { ReactNode } from "react";
import { menu, type MenuGroup } from "@shared/observables/classify";
import type { TermId } from "@shared/glossary";
import type { Chip, IocState } from "@shared/types";
import type { TagRequest } from "../ctx";

/** One type a value can be tagged as (a group's best guess, or one of its subtypes). */
export type Item = MenuGroup["items"][number];

/** A type row: a group's head (its best guess) or, when the group is open, a subtype. */
export interface TypeRowModel {
  kind: "type";
  key: string;
  group: MenuGroup;
  item: Item;
  head: boolean;
  /** Its number key (1 to 9), for the first rows. */
  num?: number;
}

/** A follow-up action on the value (make an event, identify a system, flag as IOC, …). */
export interface ActionRowModel {
  kind: "action";
  key: string;
  icon: ReactNode;
  label: ReactNode;
  hint?: string;
  danger?: boolean;
  /** Shown as a checkbox (the IOC flag) instead of the icon. */
  check?: boolean;
  /** The glossary term the action is about: its meaning shows beside the row on hover. */
  term?: TermId;
  run: () => void;
}

export type Row = TypeRowModel | ActionRowModel;

/** A side panel that replaces the rows. */
export type Sub = null | "system" | "conflict" | "other";

/** A chip already tagged on the board: it has its observable. */
export type ConfirmedChip = Chip & { observable_id: string };

/** The rows that get number keys. */
const NUMBERED_ROWS = 9;
/** "2026-03-14T08:14:05": an ISO time cut to the second. */
const ISO_SECONDS_CHARS = 19;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isConfirmed(chip: Chip | null): chip is ConfirmedChip {
  return !!chip?.confirmed && !!chip.observable_id;
}

/** The two name the same type and subtype. */
export function sameType(
  a: { type: string; subtype: string | null },
  b: { type: string; subtype: string | null },
): boolean {
  return a.type === b.type && a.subtype === b.subtype;
}

/** Counts as an IOC: flagged by the team or confirmed. */
export function isFlagged(ioc: IocState | null): boolean {
  return ioc === "yes" || ioc === "candidate";
}

/** The type rows: each group's best guess, and the subtypes of the open groups. The first rows
 * are numbered. */
export function buildTypeRows(groups: MenuGroup[], expanded: ReadonlySet<string>): TypeRowModel[] {
  const out: TypeRowModel[] = [];
  for (const g of groups) {
    const head = g.items[0];
    if (!head) continue;
    out.push({ kind: "type", key: g.key, group: g, item: head, head: true });
    if (!expanded.has(g.key)) continue;
    for (const it of g.items.slice(1))
      out.push({ kind: "type", key: `${g.key}:${it.type}.${it.subtype}`, group: g, item: it, head: false });
  }
  out.slice(0, NUMBERED_ROWS).forEach((r, i) => {
    r.num = i + 1;
  });
  return out;
}

/** The groups open at first: a chip whose subtype is not its group's best guess opens that group,
 * so "current" shows. */
export function initialExpanded(req: TagRequest): Set<string> {
  const chip = req.chip;
  if (!chip) return new Set();
  const g = menu(req.text, { before: req.before, header: req.header }).find((x) =>
    x.items.some((i) => sameType(i, chip)),
  );
  const best = g?.items[0];
  return g && best && !sameType(best, chip) ? new Set([g.key]) : new Set();
}

/** "2026-03-14 08:14:05Z": a timestamp as the event row shows it. */
export function timestampHint(iso: string): string {
  return new Date(iso).toISOString().slice(0, ISO_SECONDS_CHARS).replace("T", " ") + "Z";
}

/** A date alone makes a day-precision event; anything else is to the second. */
export function precisionOf(text: string): "day" | "second" {
  return DATE_ONLY_RE.test(text.trim()) ? "day" : "second";
}

/** What the footer says: saving, how to leave a panel, or the keys. */
export function footText({ busy, sub, intelDecided }: { busy: boolean; sub: Sub; intelDecided: boolean }): string {
  if (busy) return "Saving…";
  if (sub) return "Esc back";
  return `↵ accept · 1–9 pick · → subtypes ·${intelDecided ? "" : " I IOC ·"} Esc cancel`;
}
