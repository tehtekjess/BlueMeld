// One technical question across the grid of an investigation plan (SPEC 2.21).
import { useId, useState, type ReactElement } from "react";
import { Link2, Pencil, Plus } from "lucide-react";
import type { TechQuestion, TechSource, TechStep } from "../types";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { CellLabel } from "./CellLabel";
import { LongText } from "./LongText";
import { RowInvestigation } from "./RowInvestigation";
import { StepResult } from "./StepResult";
import { TechAnswer, WriteAnswer } from "./TechAnswer";
import { hasMany, outcomeCounts, statusLook, stepsOf, techStatus } from "./techState";
import { useTechWork } from "./techWork";

export interface TechRowProps {
  t: TechQuestion;
  /** Its place on the plan, from 1. */
  n: number;
  /** The page's address names it. */
  addressed: boolean;
}

export function TechRow({ t, n, addressed }: TechRowProps): ReactElement {
  const textId = useId();
  return (
    <li className={cx("plan-tech-row", addressed && "addressed")} id={t.id} data-keeps-focus={t.id}>
      <QuestionCell t={t} n={n} addressed={addressed} textId={textId} />
      <div className="plan-tech-ttps">
        <CellLabel>TTP</CellLabel>
        <Techniques ttps={t.ttps} />
      </div>
      <Sources t={t} textId={textId} />
    </li>
  );
}

/** The technical question, why it is asked, where it stands, its answer, and its Edit. */
function QuestionCell({ t, n, addressed, textId }: TechRowProps & { textId: string }): ReactElement {
  const { works, start } = useTechWork();
  const status = statusLook(techStatus(t));
  return (
    <div className="plan-tech-q">
      <span className="plan-tech-n" aria-hidden>
        {n}
      </span>
      <div className="plan-tech-qbody">
        <div className="plan-tech-text" id={textId} tabIndex={-1}>
          {t.text}
        </div>
        <div className="plan-chips">
          <span className={status.badge}>{status.label}</span>
          <WriteAnswer t={t} textId={textId} />
          {addressed && (
            <span className="plan-meta plan-tech-linked">
              <Link2 size={12} aria-hidden /> Linked here
            </span>
          )}
        </div>
        <RowInvestigation t={t} textId={textId} />
        {t.why && <LongText text={`Why: ${t.why}`} className="plan-tech-why" describedBy={textId} />}
        <TechAnswer t={t} textId={textId} />
      </div>
      {works && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Pencil size={14} />}
          className="plan-tech-edit"
          aria-label="Edit the technical question"
          aria-describedby={textId}
          title="Edit the technical question"
          onClick={() => start({ kind: "row", row: t })}
        />
      )}
    </div>
  );
}

/** Its TTPs, by their ids; each one's name is its tooltip. */
function Techniques({ ttps }: Pick<TechQuestion, "ttps">): ReactElement {
  if (ttps.length === 0) return <None />;
  return (
    <ul className="plan-tech-ttp-list">
      {ttps.map(({ id, name }) => (
        <li key={id}>
          <code title={name ?? undefined}>{id}</code>
          {name && <span className="sr-only">: {name}</span>}
        </li>
      ))}
    </ul>
  );
}

/** A cell with nothing in it. */
function None(): ReactElement {
  return (
    <span className="plan-meta">
      <span aria-hidden>—</span>
      <span className="sr-only">None</span>
    </span>
  );
}

/** A technical question with many queries shows this many of them, until the rest are asked for. */
const FIRST_SHOWN = 8;

/** The sources with the first of their queries, and the one whose result is being written (`openId`). */
function firstSteps(sources: readonly TechSource[], openId: string | undefined): TechSource[] {
  let before = 0;
  return sources.flatMap((s) => {
    const start = before;
    before += s.steps.length;
    const steps = s.steps.filter((k, i) => start + i < FIRST_SHOWN || k.id === openId);
    return start < FIRST_SHOWN || steps.length > 0 ? [{ ...s, steps }] : [];
  });
}

/** What came of the queries that don't show. */
function hiddenCounts(t: TechQuestion, shown: readonly TechSource[]): string {
  const there = new Set(shown.flatMap((s) => s.steps.map((k) => k.id)));
  return outcomeCounts(stepsOf(t).filter((k) => !there.has(k.id)));
}

interface SourcesProps {
  t: TechQuestion;
  /** The id of the technical question's words. */
  textId: string;
}

/** Its sources, each with its queries and actions. */
function Sources({ t, textId }: SourcesProps): ReactElement {
  const { open } = useTechWork();
  const [whole, setWhole] = useState(false);
  if (t.sources.length === 0) return <NoSources t={t} textId={textId} />;
  const folds = hasMany(t);
  const shown = folds && !whole ? firstSteps(t.sources, open?.stepId) : t.sources;
  const hidden = hiddenCounts(t, shown);
  return (
    <div className="plan-tech-sources">
      <ul className="plan-tech-source-list" aria-label="Sources">
        {shown.map((s) => (
          <Source key={s.id} s={s} t={t} textId={textId} />
        ))}
      </ul>
      {folds && (
        <div className="plan-tech-more">
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={whole}
            aria-describedby={textId}
            onClick={() => setWhole(!whole)}
          >
            {whole ? "Show fewer" : `Show all ${stepsOf(t).length} queries and actions`}
          </Button>
          {hidden && <span className="plan-meta">Not shown: {hidden}</span>}
        </div>
      )}
    </div>
  );
}

/** Nowhere to look yet: the button that adds the first source. */
function NoSources({ t, textId }: SourcesProps): ReactElement {
  const { works, start } = useTechWork();
  return (
    <div className="plan-tech-sources plan-tech-no-sources">
      <span className="plan-none">No sources yet.</span>
      {works && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus size={14} />}
          aria-describedby={textId}
          onClick={() => start({ kind: "row", row: t, addSource: true })}
        >
          Add a source
        </Button>
      )}
    </div>
  );
}

function Source({ s, t, textId }: SourcesProps & { s: TechSource }): ReactElement {
  const { works, start } = useTechWork();
  return (
    <li className="plan-tech-source">
      <div className="plan-tech-sname">
        <CellLabel>Source</CellLabel>
        <span>{s.name}</span>
        {s.gap && (
          <span className="plan-gap">
            <span className="sr-only">Missing: </span>
            {s.gap}
          </span>
        )}
      </div>
      {s.steps.length === 0 ? (
        <div className="plan-tech-no-steps">
          <span className="plan-none">No query or action yet.</span>
          {works && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Plus size={14} />}
              aria-label={`Add a query or action on ${s.name}`}
              aria-describedby={textId}
              onClick={() => start({ kind: "row", row: t })}
            >
              Add a query or action
            </Button>
          )}
        </div>
      ) : (
        <ul className="plan-tech-steps" aria-label={`Queries and actions on ${s.name}`}>
          {s.steps.map((k) => (
            <Step key={k.id} k={k} t={t} textId={textId} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Step({ k, t, textId }: SourcesProps & { k: TechStep }): ReactElement {
  const whatId = useId();
  return (
    <li className="plan-tech-step" data-keeps-focus={k.id}>
      <div className="plan-tech-what" id={whatId} tabIndex={-1}>
        <CellLabel>Query or action</CellLabel>
        <LongText text={k.what} className="plan-tech-query" describedBy={textId} />
      </div>
      <div className="plan-tech-look">
        <CellLabel>Looking for</CellLabel>
        {k.looking_for ? <LongText text={k.looking_for} className="plan-tech-said" describedBy={whatId} /> : <None />}
      </div>
      <div className="plan-tech-result">
        <CellLabel>Result</CellLabel>
        <StepResult k={k} t={t} whatId={whatId} />
      </div>
    </li>
  );
}
