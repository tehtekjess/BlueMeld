// A search box with a keyboard-driven result list: the base of the board's pickers.
import { useEffect, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { cx } from "@shared/ui/cx";
import { useEscapeLayer } from "@shared/ui/escapeLayer";
import { useFieldLabelId } from "@shared/ui/Field";

/** The most matches a picker lists below its search box. */
export const PICKER_MAX_HITS = 8;

export interface PickOption<T> {
  key: string;
  label: ReactNode;
  sub?: ReactNode;
  value: T;
}

export interface ComboProps<T> {
  options: PickOption<T>[];
  onPick: (v: T) => void;
  placeholder?: string;
  autoFocus?: boolean;
  query: string;
  setQuery: (q: string) => void;
  inputClass?: string;
}

/** A search box with a keyboard-driven result list. Picking an option clears the query. Inside a Field,
 * the label names the box. While the list shows it is the topmost escape layer: Escape closes the
 * list, not the dialog or drawer the box is in. */
export function Combo<T>({
  options,
  onPick,
  placeholder,
  autoFocus,
  query,
  setQuery,
  inputClass,
}: ComboProps<T>): ReactElement {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const labelledBy = useFieldLabelId();
  const listShown = open && options.length > 0;
  useEscapeLayer(() => setOpen(false), listShown);
  useEffect(() => setActive(0), [query]);
  const pick = (o: PickOption<T>): void => {
    onPick(o.value);
    setQuery("");
    setOpen(false);
  };
  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    const current = options[active];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && open && current) {
      // only a shown option: after a pick the list is closed, so a second Enter picks nothing
      e.preventDefault();
      e.stopPropagation();
      pick(current);
    }
  };
  return (
    <div className="combo" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <input
        className={cx("input", inputClass)}
        value={query}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-expanded={open}
        aria-labelledby={labelledBy}
      />
      {listShown && (
        <div className="combo-list" role="listbox">
          {options.map((o, i) => (
            <button
              key={o.key}
              type="button"
              role="option"
              aria-selected={i === active}
              className={cx("combo-item", i === active && "active")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
              onMouseEnter={() => setActive(i)}
            >
              <span className="grow ellipsis">{o.label}</span>
              {o.sub && <span className="faint tiny">{o.sub}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
