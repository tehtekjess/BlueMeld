// What came of a query or an action (SPEC 2.21), and recording it from its cell, without opening the technical question.
import { useEffect, useState, type ReactElement } from "react";
import { Pencil } from "lucide-react";
import type { StepOutcome, TechQuestion, TechStep } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { useSubmit } from "../ui/useSubmit";
import { byWhen } from "./bits";
import { CellForm } from "./CellForm";
import { CitedCards } from "./CitedCards";
import { LongText } from "./LongText";
import type { SentResult } from "./techData";
import { isLeft, outcomeLook, OUTCOMES } from "./techState";
import { useTechWork } from "./techWork";

/** The note's box grows to this many lines, then scrolls. */
const MAX_ROWS = 8;

export interface StepResultProps {
  k: TechStep;
  /** The technical question it is for. */
  t: TechQuestion;
  /** The id of the query's words. */
  whatId: string;
}

export function StepResult({ k, t, whatId }: StepResultProps): ReactElement {
  const { works, open, start } = useTechWork();
  if (open?.kind === "result" && open.stepId === k.id) return <ResultForm k={k} whatId={whatId} />;
  const look = outcomeLook(k.outcome);
  const recorded = k.outcome !== "todo" || k.note !== "";
  return (
    <>
      <div className="plan-tech-result-head">
        <span className={look.badge}>{look.label}</span>
        {works && (
          <RecordButton
            waits={isLeft(k.outcome)}
            whatId={whatId}
            onClick={() => start({ kind: "result", row: t, stepId: k.id })}
          />
        )}
      </div>
      {k.note && <LongText text={k.note} className="plan-tech-said" describedBy={whatId} />}
      {recorded && k.by && <span className="plan-meta">{byWhen(k.by, k.at)}</span>}
      <CitedCards k={k} t={t} whatId={whatId} />
    </>
  );
}

interface RecordButtonProps {
  /** Nothing has come of it yet. */
  waits: boolean;
  whatId: string;
  onClick: () => void;
}

/** Records what came of a query: in words while that is the next thing to do, as a pencil once it is done. */
function RecordButton({ waits, whatId, onClick }: RecordButtonProps): ReactElement {
  return (
    <Button
      size="sm"
      variant={waits ? "default" : "ghost"}
      icon={waits ? undefined : <Pencil size={14} />}
      aria-label="Record the result"
      aria-describedby={whatId}
      title="Record the result"
      onClick={onClick}
    >
      {waits && "Record"}
    </Button>
  );
}

/** What of a result differs from the one its form opened on. */
function changedResult(opened: TechStep, outcome: StepOutcome, note: string): SentResult {
  return {
    ...(outcome !== opened.outcome && { outcome }),
    ...(note.trim() !== opened.note && { note: note.trim() }),
  };
}

/** The result opened in its cell: what came of the query, and a note. */
function ResultForm({ k, whatId }: Omit<StepResultProps, "t">): ReactElement {
  const { changes, saves, done, setUnsaved } = useTechWork();
  const [opened] = useState(k); // somebody else may record one while this one is written
  const [outcome, setOutcome] = useState(k.outcome);
  const [note, setNote] = useState(k.note);
  const sent = changedResult(opened, outcome, note);
  const unsaved = Object.keys(sent).length > 0;
  useEffect(() => setUnsaved(unsaved), [setUnsaved, unsaved]);
  const save = useSubmit(
    async () => {
      await changes.record(k.id, sent);
      done();
    },
    { ready: unsaved && saves },
  );
  const meanwhile = k.at !== opened.at && !save.busy;
  return (
    <CellForm save={save} ready={unsaved && saves}>
      {meanwhile && (
        <p className="plan-meta">
          {k.by?.name ?? "Somebody"} recorded “{outcomeLook(k.outcome).label}” meanwhile{k.note && `: “${k.note}”`}.
        </p>
      )}
      <select
        className="select"
        value={outcome}
        aria-label="Result"
        aria-describedby={whatId}
        autoFocus
        onChange={(e) => setOutcome(OUTCOMES.find((o) => o === e.target.value) ?? outcome)}
      >
        {OUTCOMES.map((o) => (
          <option key={o} value={o}>
            {outcomeLook(o).label}
          </option>
        ))}
      </select>
      <AutoTextarea
        minRows={2}
        maxRows={MAX_ROWS}
        value={note}
        aria-label="Note"
        aria-describedby={whatId}
        placeholder="What came back"
        onChange={(e) => setNote(e.target.value)}
      />
    </CellForm>
  );
}
