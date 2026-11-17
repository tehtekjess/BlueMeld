import type { TtpCounts } from "@shared/types";

function ttpTone(c: TtpCounts): string {
  if (c.returned) return "warn";
  if (c.under_review) return "intel";
  return c.accepted === c.total ? "ok" : "";
}

/** An investigation's TTP reports in a few words, "2 in review · 4 accepted", and the tone to show them in. */
export function ttpSummary(c: TtpCounts | undefined): { text: string; tone: string } | null {
  if (!c?.total) return null;
  const parts = [
    c.returned && `${c.returned} returned`,
    c.draft && `${c.draft} draft`,
    c.under_review && `${c.under_review} in review`,
    c.accepted && `${c.accepted} accepted`,
  ].filter((p): p is string => !!p);
  return { text: parts.join(" · ") || `${c.total}`, tone: ttpTone(c) };
}
