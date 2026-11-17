import type { ReactElement } from "react";
import type { Completeness } from "../types";
import { cx } from "../ui/cx";
import { Term } from "../ui/Term";

/** Below this share of required fields met, the meter turns from warning to danger. */
const WARN_FROM_SHARE = 0.6;
const PERCENT = 100;

/** The meter's colour for the share of required fields met (0..1). */
function toneOf(share: number): "ok" | "warn" | "danger" {
  if (share >= 1) return "ok";
  if (share >= WARN_FROM_SHARE) return "warn";
  return "danger";
}

export interface CompletenessMeterProps {
  c: Completeness;
  /** A bar and a percentage only, for lists. */
  compact?: boolean;
  /** Say what completeness means on hover and focus (a glossary term, so a focusable button): not inside
   * another control, such as a list row's button. */
  explain?: boolean;
}

/** The bar and its counts. */
function Meter({ c, compact, title }: CompletenessMeterProps & { title: string | undefined }): ReactElement {
  const req = c.required_total ? c.required_met / c.required_total : 1;
  const rec = c.recommended_total ? c.recommended_met / c.recommended_total : 1;
  return (
    <span className={cx("completeness", `tone-${toneOf(req)}`, compact && "compact")} title={title}>
      <span className="completeness-bar">
        <span className="completeness-fill" style={{ width: `${Math.round(req * PERCENT)}%` }} />
      </span>
      {!compact && (
        <span className="small">
          <b>{c.required_met}</b>/{c.required_total} required · {c.recommended_met}/{c.recommended_total} recommended
        </span>
      )}
      {compact && <span className="small mono">{Math.round(req * PERCENT)}%</span>}
      {rec < 1 && !compact && (
        <span className="faint small">({c.recommended_total - c.recommended_met} to strengthen)</span>
      )}
    </span>
  );
}

/** How complete a TTP report is: a bar for the required fields, and the counts of required and
 * recommended fields met. */
export function CompletenessMeter({ c, compact, explain }: CompletenessMeterProps): ReactElement {
  const counts = `Required ${c.required_met}/${c.required_total} · recommended ${c.recommended_met}/${c.recommended_total}`;
  const meter = <Meter c={c} compact={compact} title={explain ? undefined : counts} />;
  return explain ? (
    <Term id="completeness" label={counts}>
      {meter}
    </Term>
  ) : (
    meter
  );
}
