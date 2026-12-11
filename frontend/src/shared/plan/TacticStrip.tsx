import type { ReactElement } from "react";
import { TriangleAlert } from "lucide-react";
import { plural } from "../format";
import { cx } from "../ui/cx";
import { hypothesesCount, waitingWords, type TacticGroup } from "./hypotheses";
import { answeredWords } from "./questions";
import "./plan-tactics.css";

interface TacticStripProps {
  groups: readonly TacticGroup[];
  /** The tactic shown alone, by its shortname; null while all of them show. */
  chosen: string | null;
  /** Show one tactic alone, or (null) all of them. */
  onChoose: (id: string | null) => void;
}

/** Every ATT&CK tactic as a cell that says what the plan holds under it: its hypotheses, or that none is expected; how
 * many of their questions are answered; what waits for approval; and the TTP reports filed under it, marked where no
 * hypothesis expects them. Choosing a cell shows that tactic alone, and choosing it again shows them all. */
export function TacticStrip({ groups, chosen, onChoose }: TacticStripProps): ReactElement {
  const planned = groups.filter((g) => g.current > 0).length;
  const unexpected = groups.filter((g) => g.unexpected).length;
  const notExpected = groups.filter((g) => g.notExpected).length;
  return (
    <section className="plan-tactics" aria-labelledby="plan-tactics-title">
      <div className="plan-section-head">
        <h2 id="plan-tactics-title">Tactics</h2>
        <span className="plan-meta">
          {planned} of {groups.length} have a hypothesis
          {notExpected > 0 && ` · ${notExpected} not expected`}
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
            <TacticCell g={g} active={chosen === g.id} onChoose={() => onChoose(chosen === g.id ? null : g.id)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What a tactic has: its hypotheses, or why it has none. */
function stateOf(g: TacticGroup): string {
  if (g.current) return hypothesesCount(g.current);
  return g.notExpected ? "Not expected" : "No hypothesis yet";
}

/** The lines of a cell under its name: its hypotheses, how many of their questions are answered, what waits, and its
 * TTP reports (empty for none). */
function linesOf(g: TacticGroup): { state: string; progress: string; waiting: string; reports: string } {
  return {
    state: stateOf(g),
    progress: answeredWords(g),
    waiting: waitingWords(g),
    reports: g.ttpReports ? plural(g.ttpReports, "TTP report") : "",
  };
}

/** A cell's look: dashed while the tactic has no hypothesis, and greyed while none is expected. */
function lookOf(g: TacticGroup, active: boolean): string {
  const blank = g.current === 0;
  return cx(
    "plan-tactic",
    blank && (g.notExpected ? "is-off" : "is-blank"),
    g.unexpected && "is-unexpected",
    active && "active",
  );
}

/** What it covers, and why nothing is expected there. */
function tipOf({ gloss, notExpected }: TacticGroup): string | undefined {
  return notExpected ? [gloss, `Not expected: ${notExpected.reason}`].filter(Boolean).join(". ") : gloss;
}

function TacticCell({ g, active, onChoose }: { g: TacticGroup; active: boolean; onChoose: () => void }): ReactElement {
  const { state, progress, waiting, reports } = linesOf(g);
  return (
    <button
      type="button"
      className={lookOf(g, active)}
      aria-pressed={active}
      aria-label={`${g.name}: ${[state, progress, waiting, reports].filter(Boolean).join(", ")}`}
      title={tipOf(g)}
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
