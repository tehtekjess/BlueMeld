import type { ReactElement } from "react";
import { TriangleAlert } from "lucide-react";
import { plural } from "../format";
import { cx } from "../ui/cx";
import { hypothesesCount, waitingWords, type TacticGroup } from "./hypotheses";
import { answeredWords } from "./questions";
import "./plan-tactics.css";

interface TacticStripProps {
  groups: readonly TacticGroup[];
  /** The tactic shown alone, by its shortname; none while all of them show. */
  chosen: string | undefined;
  /** Show one tactic alone, or (undefined) all of them. */
  onChoose: (id: string | undefined) => void;
}

/** Every ATT&CK tactic as a cell that says what the plan holds under it: its hypotheses, how many of their questions are
 * answered, what waits for approval, and the TTP reports filed under it, marked where no hypothesis expects them. Choosing a cell shows that tactic alone,
 * and choosing it again shows them all. */
export function TacticStrip({ groups, chosen, onChoose }: TacticStripProps): ReactElement {
  const planned = groups.filter((g) => g.current > 0).length;
  const unexpected = groups.filter((g) => g.unexpected).length;
  return (
    <section className="plan-tactics" aria-labelledby="plan-tactics-title">
      <div className="plan-section-head">
        <h2 id="plan-tactics-title">Tactics</h2>
        <span className="plan-meta">
          {planned} of {groups.length} have a hypothesis
        </span>
        {unexpected > 0 && (
          <span className="plan-unexpected">
            <TriangleAlert size={13} aria-hidden />
            {unexpected === 1 ? "1 tactic has" : `${unexpected} tactics have`} TTP reports but no hypothesis
          </span>
        )}
      </div>
      <ul className="plan-tactic-grid">
        {groups.map((g) => (
          <li key={g.id}>
            <TacticCell g={g} active={chosen === g.id} onChoose={() => onChoose(chosen === g.id ? undefined : g.id)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The lines of a cell under its name: its hypotheses, how many of their questions are answered, what waits, and its
 * TTP reports (empty for none). */
function linesOf(g: TacticGroup): { state: string; progress: string; waiting: string; reports: string } {
  return {
    state: g.current ? hypothesesCount(g.current) : "No hypothesis yet",
    progress: answeredWords(g),
    waiting: waitingWords(g),
    reports: g.ttpReports ? plural(g.ttpReports, "TTP report") : "",
  };
}

function TacticCell({ g, active, onChoose }: { g: TacticGroup; active: boolean; onChoose: () => void }): ReactElement {
  const { state, progress, waiting, reports } = linesOf(g);
  return (
    <button
      type="button"
      className={cx("plan-tactic", g.current === 0 && "is-blank", g.unexpected && "is-unexpected", active && "active")}
      aria-pressed={active}
      aria-label={`${g.name}: ${[state, progress, waiting, reports].filter(Boolean).join(", ")}`}
      title={g.gloss}
      onClick={onChoose}
    >
      <span className="plan-tactic-name">{g.name}</span>
      <span className="plan-tactic-state">{state}</span>
      {progress && <span className="plan-tactic-state">{progress}</span>}
      {waiting && <span className="plan-tactic-waiting">{waiting}</span>}
      {reports && (
        <span className={cx("plan-tactic-ttp", g.unexpected && "unexpected")}>
          {g.unexpected && <TriangleAlert size={12} aria-hidden />}
          {reports}
        </span>
      )}
    </button>
  );
}
