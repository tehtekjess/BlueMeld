// The TTP report's technique: shown with its tactic, or searched for (a new report starts here).
import { useState, type ReactElement } from "react";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { cx } from "@shared/ui/cx";
import { Term } from "@shared/ui/Term";
import { useLatestChoice } from "@shared/ui/useLatestSave";
import { useSubmit } from "@shared/ui/useSubmit";
import { tacticLabel } from "@shared/format";
import type { Technique, TTPReport } from "@shared/types";
import { TechniqueSearch } from "../forms/TechniqueSearch";
import type { FormCalls } from "./formCalls";

interface SectionProps {
  t: TTPReport;
  calls: FormCalls;
}

/** The technique's tactic: a choice when the technique serves several. */
function TacticChoice({ t, calls }: SectionProps): ReactElement | null {
  if (t.tactics.length === 1) return <span className="muted small">{tacticLabel(t.tactics[0])}</span>;
  if (t.tactics.length <= 1) return null;
  return <TacticSelect t={t} calls={calls} />;
}

/** A pick shows at once and saves one at a time, the last pick winning. */
function TacticSelect({ t, calls }: SectionProps): ReactElement {
  const tactic = useLatestChoice(t.tactic || "", (v: string) => calls.call(() => calls.patch({ tactic: v || null })));
  return (
    <span id="ttp-core-tactic">
      <select
        className={cx("select input-sm", !tactic.value && "warn")}
        style={{ width: "auto" }}
        value={tactic.value}
        onChange={(e) => tactic.choose(e.target.value)}
        aria-label="Tactic"
      >
        <option value="">Pick the tactic…</option>
        {t.tactics.map((x) => (
          <option key={x} value={x}>
            {tacticLabel(x)}
          </option>
        ))}
      </select>
    </span>
  );
}

export function TechniqueSection({ t, calls }: SectionProps): ReactElement {
  const [changing, setChanging] = useState(!t.attack_id);
  // a second Enter or click while the first pick is saving sends nothing
  const { submit: pick } = useSubmit((x: Technique) =>
    calls.call(async () => {
      await calls.patch({ attack_id: x.attack_id });
      setChanging(false);
    }),
  );
  return (
    <section className="tf-sec" id="ttp-core-attack_id">
      <div className="tf-label">
        <Term id="technique">Technique</Term>
      </div>
      {changing ? (
        <div className="col" style={{ gap: 6 }}>
          <TechniqueSearch autoFocus selected={t.attack_id} onPick={(x) => void pick(x)} />
          {t.attack_id && (
            <button className="linklike small" style={{ alignSelf: "flex-start" }} onClick={() => setChanging(false)}>
              Keep {t.attack_id}
            </button>
          )}
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 8 }}>
          <TechniqueLabel t={t.technique} attackId={t.attack_id} />
          <button className="linklike small" onClick={() => setChanging(true)}>
            Change
          </button>
          <TacticChoice t={t} calls={calls} />
        </div>
      )}
      {t.technique?.gloss && !changing && <div className="muted small">{t.technique.gloss}</div>}
    </section>
  );
}
