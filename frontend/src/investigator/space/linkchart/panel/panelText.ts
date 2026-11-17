// Words and badge styles the side panels share, and small lookups over the chart context.

import type { Campaign, ChartBoard, IocState, Question } from "@shared/types";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";

/** A campaign's confidence, weakest first. */
export const CONFIDENCES: readonly Campaign["confidence"][] = ["suspected", "likely", "confirmed"];

/** The confidence choices, capitalised: "Suspected", "Likely", "Confirmed". */
export const CONFIDENCE_OPTIONS = CONFIDENCES.map((v) => ({ value: v, label: v.charAt(0).toUpperCase() + v.slice(1) }));

/** Every question anchored at `key` ("investigation:inv_…"), open or not. */
export function questionsAbout(ctx: ChartCtx, key: string): Question[] {
  return ctx.questions.filter((q) => `${q.anchor.kind}:${q.anchor.id}` === key);
}

/** What joins a group's boards: the shared observables' values, or people's links. */
export function linkedBy(ctx: ChartCtx, g: VGroup): string {
  const values = g.data.observable_ids.map((id) => ctx.obs.get(id)?.value).filter(Boolean);
  return values.length ? values.join(", ") : "links set by people";
}

/** The badge style for a board's confidence in its theory. */
export function confidenceBadge(confidence: ChartBoard["confidence"]): string {
  if (confidence === "high") return "badge-ok";
  if (confidence === "medium") return "badge-warn";
  return "";
}

/** The badge style for a TTP report's status. */
export function ttpStatusBadge(status: string): string {
  if (status === "accepted") return "badge-ok";
  if (status === "returned") return "badge-danger";
  return "";
}

/** An observable's IOC state in words. */
export function iocLabel(ioc: IocState): string {
  if (ioc === "yes") return "IOC";
  if (ioc === "candidate") return "IOC candidate";
  if (ioc === "no") return "not an IOC";
  return "not assessed";
}

/** The badge style for an observable's IOC state. */
export function iocBadge(ioc: IocState): string {
  if (ioc === "yes") return "badge-danger";
  if (ioc === "candidate") return "badge-warn";
  return "";
}
