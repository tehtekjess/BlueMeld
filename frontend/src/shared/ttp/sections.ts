// The sections of the read-only TTP report view, and what each one is given.
import type { ReactNode } from "react";
import type { Evidence, FormField, ObservableRef, TemplateValue, TTPReport, TTPSnapshot } from "../types";

/** The sections, in the order the view shows them. */
export const TTP_SECTIONS = [
  "summary",
  "assessment",
  "fields",
  "systems",
  "observables",
  "events",
  "evidence",
  "investigations",
] as const;
export type TtpSection = (typeof TTP_SECTIONS)[number];

/** What every section of the view is given. */
export interface TtpSectionProps {
  ttp: TTPReport | TTPSnapshot;
  /** A released version for Management: plain-language text, released evidence only. */
  mgmt: boolean;
  /** Controls the caller adds to the section's heading. */
  extra?: ReactNode;
  eventExtra?: (eventId: string) => ReactNode;
  onSystem?: (systemId: string) => void;
  onObservable?: (o: ObservableRef) => void;
  onInvestigation?: (id: string) => void;
  /** Each evidence item's number (E1, E2, …) by id. */
  evIndex: ReadonlyMap<string, number>;
  /** Where an evidence item downloads from; null when it is not available. */
  href: (e: Evidence) => string | null;
}

/** The report's fields, or none for a snapshot frozen before reports had them. */
export function fieldsOf(ttp: TTPReport | TTPSnapshot): FormField[] {
  return ttp.fields ?? [];
}

/** A template value of the report, if it has one (snapshots frozen before templates have none). */
export function templateValueOf(ttp: TTPReport | TTPSnapshot, key: string): TemplateValue | undefined {
  return ttp.template_values?.[key];
}
