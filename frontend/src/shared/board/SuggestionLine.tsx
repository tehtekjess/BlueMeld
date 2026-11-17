// A Management suggestion on a comment card: tie or untie an observable on a TTP report.
import type { ReactElement } from "react";
import { Link2 } from "lucide-react";
import type { Suggestion } from "../types";
import { obsLabel } from "../observables/labels";
import { cx } from "../ui/cx";

const STATUS_BADGE: Readonly<Record<string, string>> = { applied: "badge-ok", declined: "badge-outline" };

/** Where a tie files the value: under a field, or as supporting. */
function TieTarget({ s }: { s: Suggestion }): ReactElement | null {
  if (s.type === "untie_observable") return null;
  if (!s.field_key) return <>{" as supporting"}</>;
  return (
    <>
      {" "}
      as <b>{s.field_key}</b>
    </>
  );
}

/** A Management suggestion: tie or untie an observable on a TTP report. Apply/decline
 * controls come from the caller through `footer`. */
export function SuggestionLine({ s }: { s: Suggestion }): ReactElement {
  const verb = s.type === "untie_observable" ? "Untie" : "Tie";
  return (
    <div className={cx("suggestion", `suggestion-${s.status}`)}>
      <Link2 size={13} />
      <span>
        {verb} <b className="mono">{s.value}</b> <span className="muted">({obsLabel(s.observable_type)})</span>
        <TieTarget s={s} />
      </span>
      <span className="spacer" />
      <span className={cx("badge", STATUS_BADGE[s.status] ?? "badge-warn")}>{s.status}</span>
      {s.note && <span className="small muted">“{s.note}”</span>}
    </div>
  );
}
