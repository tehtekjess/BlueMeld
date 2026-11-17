import { useEffect, useState, type ReactElement } from "react";
import { Modal } from "@shared/ui/Modal";
import { QueryView } from "@shared/ui/QueryView";
import type { Technique } from "@shared/types";
import { TECHNIQUE_SEARCH_MIN_CHARS, useTechniqueSearch } from "./data";

const SEARCH_DEBOUNCE_MS = 200;
const RESULTS_SHOWN = 30;

interface TechniquePickModalProps {
  onClose: () => void;
  onPick: (t: Technique) => void;
}

/** Search ATT&CK for the technique to give its own template. */
export function TechniquePickModal({ onClose, onPick }: TechniquePickModalProps): ReactElement {
  const [q, setQ] = useState("");
  const [deb, setDeb] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDeb(q.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);
  const res = useTechniqueSearch(deb);
  const searching = deb.length >= TECHNIQUE_SEARCH_MIN_CHARS;
  return (
    <Modal title="Override a technique's template" onClose={onClose}>
      <input
        className="input"
        placeholder="Search ATT&CK by ID or name"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
      />
      <div className="pick-list" style={{ marginTop: 8 }}>
        {searching ? (
          <QueryView query={res} errorTitle="Could not search ATT&CK">
            {(rows) =>
              rows.slice(0, RESULTS_SHOWN).map((t) => (
                <button key={t.attack_id} type="button" className="pick-row" onClick={() => onPick(t)}>
                  <span className="mono small">{t.attack_id}</span> {t.name}
                  {t.is_subtechnique && <span className="muted tiny"> (inherits from {t.parent_id})</span>}
                </button>
              ))
            }
          </QueryView>
        ) : (
          <div className="muted small">Type at least two characters.</div>
        )}
      </div>
    </Modal>
  );
}
