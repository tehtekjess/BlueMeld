// The tag menu's writes: tag a value on the board (or change a chip's type), and read the
// server's answers.
import { api, errorDetail, HTTP_STATUS } from "@shared/api";
import { invalidValue, rememberChoice } from "@shared/observables/classify";
import type { Card, InvestigationObservable } from "@shared/types";
import type { TagRequest } from "../ctx";
import type { ConfirmedChip, Item } from "./model";

/** What a tag needs to know about where the value came from. */
export interface TagSource {
  invId: string;
  req: TagRequest;
  /** The selected text, which the classifier remembers the choice for. */
  text: string;
  /** Flag the new observable as an IOC. */
  ioc: boolean;
  confirmedChip: ConfirmedChip | null;
  /** The card the value was selected in: its evidence backs the observable. */
  card: Card | undefined;
}

/** The span of the card the value was selected in, when there is one. */
function cardSpan(req: TagRequest): { card_id: string; start: number; end: number } | Record<string, never> {
  const { cardId, start, end } = req;
  if (!cardId || typeof start !== "number" || typeof end !== "number") return {};
  return { card_id: cardId, start, end };
}

function cardEvidence(card: Card | undefined): string[] {
  const ev = card?.evidence;
  return ev && !ev.tombstoned ? [ev.id] : [];
}

/** Change the confirmed chip's subtype (same type): the observable stays. */
async function retag(src: TagSource, chip: ConfirmedChip, it: Item): Promise<string> {
  if (chip.subtype !== it.subtype)
    await api.patch(`/investigations/${src.invId}/observables/${chip.observable_id}`, { subtype: it.subtype });
  rememberChoice(src.text, it.type, it.subtype);
  return chip.observable_id;
}

/** Tag `it` on the board (or change the chip's type); resolves to the observable's id. A chip
 * tagged as another type is replaced by a new observable. A value the type can't hold (an IP that is
 * no address) is refused before anything is sent, with the server's message. */
export async function tagItem(src: TagSource, it: Item): Promise<string> {
  const problem = invalidValue(it.type, it.value);
  if (problem) throw new Error(problem);
  const chip = src.confirmedChip;
  if (chip?.type === it.type) return retag(src, chip, it);
  if (chip) await api.del(`/investigations/${src.invId}/observables/${chip.observable_id}`);
  const r = await api.post<InvestigationObservable>(`/investigations/${src.invId}/observables`, {
    type: it.type,
    subtype: it.subtype,
    value: it.value,
    mark: "observed",
    ioc: src.ioc,
    evidence_ids: cardEvidence(src.card),
    ...cardSpan(src.req),
  });
  rememberChoice(src.text, it.type, it.subtype);
  return r.observable_id || r.id;
}

/** A 409 from adding an identifier that names another system: the server offers to merge them. */
export interface MergeOffer {
  message: string;
  system: { id: string; label: string };
}

/** The merge offer in a failed identifier request, or null for any other error. */
export function mergeOffer(e: unknown): MergeOffer | null {
  const d = errorDetail(e, HTTP_STATUS.conflict);
  if (d?.offer !== "merge" || typeof d.message !== "string") return null;
  const sys: unknown = d.system;
  if (typeof sys !== "object" || sys === null) return null;
  const { id, label } = sys as Record<string, unknown>;
  if (typeof id !== "string" || typeof label !== "string") return null;
  return { message: d.message, system: { id, label } };
}

/** Put the focus back where the menu was opened from (a text field gets its selection back). */
export function restoreFocus(r: TagRequest["restore"]): void {
  if (!r?.el || !document.contains(r.el)) return;
  const el = r.el;
  el.focus();
  if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)) return;
  if (typeof r.start === "number" && typeof r.end === "number") el.setSelectionRange(r.start, r.end);
}
