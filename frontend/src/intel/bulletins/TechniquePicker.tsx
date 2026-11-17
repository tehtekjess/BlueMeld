import { useEffect, useMemo, useState, type ReactElement } from "react";
import { X } from "lucide-react";
import { useFieldLabelId } from "@shared/ui/Field";
import { QueryState } from "@shared/ui/QueryState";
import { useAllTechniques, useTechniqueSearch } from "./data";

const SEARCH_DEBOUNCE_MS = 200;
/** Characters typed before the search runs. */
const MIN_SEARCH_CHARS = 2;
const RESULTS_SHOWN = 12;

interface TechniquePickerProps {
  /** ATT&CK IDs chosen. */
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}

/** The ATT&CK techniques a bulletin names: chips, and a search to add more. Inside a Field, the field's label
 * names the search. */
export function TechniquePicker({ value, onChange, disabled }: TechniquePickerProps): ReactElement {
  const labelId = useFieldLabelId();
  const [q, setQ] = useState("");
  const [deb, setDeb] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDeb(q.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);
  const searching = deb.length >= MIN_SEARCH_CHARS;
  const res = useTechniqueSearch(deb, searching);
  const all = useAllTechniques();
  const names = useMemo(() => new Map((all.data ?? []).map((t) => [t.attack_id, t.name])), [all.data]);
  const results = res.data ?? [];
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row-wrap">
        {value.map((t) => (
          <span key={t} className="chip confirmed" style={{ cursor: "default" }}>
            <span className="mono">{t}</span> {names.get(t)}
            {!disabled && (
              <button
                type="button"
                className="chip-x"
                onClick={() => onChange(value.filter((x) => x !== t))}
                aria-label={`Remove ${t}`}
              >
                <X size={11} />
              </button>
            )}
          </span>
        ))}
        {!value.length && <span className="muted small">None yet</span>}
      </div>
      {!disabled && (
        <div className="tech-picker">
          <input
            className="input"
            placeholder="Search ATT&CK by ID or name"
            aria-labelledby={labelId}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {searching && res.isError && <QueryState query={res} errorTitle="Could not search ATT&CK" />}
          {searching && results.length > 0 && (
            <div className="menu tech-results">
              {results.slice(0, RESULTS_SHOWN).map((t) => (
                <button
                  key={t.attack_id}
                  type="button"
                  disabled={value.includes(t.attack_id)}
                  onClick={() => {
                    onChange([...value, t.attack_id]);
                    setQ("");
                  }}
                >
                  <span className="mono small">{t.attack_id}</span> {t.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
