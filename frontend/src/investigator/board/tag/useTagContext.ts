// What the tag menu needs to know about the board: whether the team can tag, the chip it was
// opened on, the IOC rules, and the TTP draft open in the drawer.
import type { Card, Chip, InvestigationObservable, TTPReport } from "@shared/types";
import type { QueryLike } from "@shared/ui/QueryState";
import { useCards, useObservables, useTTPReport } from "../../data";
import { canEdit, useBoardCtx, type BoardApi, type TagRequest } from "../ctx";
import { isConfirmed, type ConfirmedChip } from "./model";

export interface TagContext {
  b: BoardApi;
  /** The chip the menu was opened on, if any. */
  chip: Chip | null;
  /** That chip, when it is already tagged on the board. */
  confirmedChip: ConfirmedChip | null;
  editable: boolean;
  /** The Intel cell confirms IOCs: a team flag makes a candidate. */
  fusion: boolean;
  intelLabel: string;
  /** The Intel cell's IOC decision on the chip's observable: then the team can't change it. */
  intelDecision: "yes" | "no" | null;
  /** The board's observables, where the decision is read: if they failed, the menu says so. */
  observables: QueryLike<InvestigationObservable[]>;
  intelDecidedText: string;
  /** The card the value was selected in. */
  card: Card | undefined;
  /** The TTP draft open in the drawer, when it can be edited. */
  draft: TTPReport | null;
}

/** Once the Intel cell has said yes or no on a value, the team can't flag or unflag it here
 * either (the Observables tab follows the same rule). */
function intelDecisionOf(o: InvestigationObservable | undefined): "yes" | "no" | null {
  if (o?.ioc_by_role !== "intel") return null;
  return o.ioc === "yes" || o.ioc === "no" ? o.ioc : null;
}

/** The TTP report open in the drawer, when it is an editable draft. */
function editableDraft(data: TTPReport | undefined, ttpId: string | null): TTPReport | null {
  return data?.editable && data.id === ttpId ? data : null;
}

export function useTagContext(req: TagRequest): TagContext {
  const b = useBoardCtx();
  const cards = useCards(b.invId);
  const draftQ = useTTPReport(b.ttpId);
  const boardObs = useObservables(b.invId);
  const chip = req.chip ?? null;
  const confirmedChip = isConfirmed(chip) ? chip : null;
  const intelLabel = b.labels.intel_cell || "Intel cell";
  const chipObs = confirmedChip ? boardObs.data?.find((o) => o.id === confirmedChip.observable_id) : undefined;
  return {
    b,
    chip,
    confirmedChip,
    editable: canEdit(b),
    fusion: b.board.settings.ioc_mode === "fusion_confirms",
    intelLabel,
    intelDecision: intelDecisionOf(chipObs),
    observables: boardObs,
    intelDecidedText: `The ${intelLabel} set this IOC decision; ask them to change it`,
    card: req.cardId ? cards.data?.find((c) => c.id === req.cardId) : undefined,
    draft: editableDraft(draftQ.data, b.ttpId),
  };
}
