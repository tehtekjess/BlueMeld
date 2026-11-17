import type { ReactElement } from "react";
import { cx } from "@shared/ui/cx";
import { Tlp } from "@shared/ui/Tlp";
import { TLP_ORDER } from "./constants";

interface TlpChipsProps {
  /** Reports per TLP level; when given, only levels with reports get a chip, with the count. */
  counts?: Record<string, number>;
  value: string[];
  onChange: (v: string[]) => void;
}

/** TLP filter as toggle chips. Empty selection = all. A level that is on keeps its chip (with 0) when no report
 * has it any more, so a filter is never applied without a chip that shows it and turns it off. */
export function TlpChips({ counts, value, onChange }: TlpChipsProps): ReactElement | null {
  const levels = TLP_ORDER.filter((t) => !counts || (counts[t] ?? 0) > 0 || value.includes(t));
  if (!levels.length) return null;
  return (
    <div className="mg-tlpchips" role="group" aria-label="Filter by TLP">
      {levels.map((t) => {
        const on = value.includes(t);
        return (
          <button
            key={t}
            type="button"
            className={cx("mg-tlpchip", on && "on")}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== t) : [...value, t])}
          >
            <Tlp tlp={t} />
            {counts && <span className="mg-tlpcount">{counts[t] ?? 0}</span>}
          </button>
        );
      })}
      {value.length > 0 && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([])}>
          Clear
        </button>
      )}
    </div>
  );
}
