// The answer to a technical question (SPEC 2.21), and writing it in its row.
import { useEffect, useState, type ReactElement } from "react";
import { Pencil } from "lucide-react";
import type { TechQuestion } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { useSubmit } from "../ui/useSubmit";
import { byWhen } from "./bits";
import { CellForm } from "./CellForm";
import { LongText } from "./LongText";
import { useTechWork } from "./techWork";

/** The box grows to this many lines, then scrolls. */
const MAX_ROWS = 10;

export interface TechAnswerProps {
  t: TechQuestion;
  /** The id of the technical question's words. */
  textId: string;
}

/** Its answer, or the box it is written in. */
export function TechAnswer({ t, textId }: TechAnswerProps): ReactElement | null {
  const { works, open, start } = useTechWork();
  if (open?.kind === "answer" && open.row.id === t.id) return <AnswerForm t={t} textId={textId} />;
  const write = (): void => start({ kind: "answer", row: t });
  return t.answer && <Answered answer={t.answer} textId={textId} onEdit={works ? write : undefined} />;
}

/** The button that answers one that isn't answered; none while its answer is being written. */
export function WriteAnswer({ t, textId }: TechAnswerProps): ReactElement | null {
  const { works, open, start } = useTechWork();
  const writing = open?.kind === "answer" && open.row.id === t.id;
  if (!works || t.answer || writing) return null;
  return (
    <Button
      size="sm"
      className="plan-tech-answer-button"
      aria-describedby={textId}
      onClick={() => start({ kind: "answer", row: t })}
    >
      Answer
    </Button>
  );
}

interface AnsweredProps {
  answer: NonNullable<TechQuestion["answer"]>;
  textId: string;
  onEdit: (() => void) | undefined;
}

function Answered({ answer, textId, onEdit }: AnsweredProps): ReactElement {
  return (
    <div className="plan-tech-answer">
      <div className="plan-tech-answer-said">
        <span className="sr-only">Answer: </span>
        <LongText text={answer.text} className="plan-tech-said" describedBy={textId} />
        <span className="plan-meta">{byWhen(answer.by, answer.at)}</span>
      </div>
      {onEdit && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Pencil size={14} />}
          aria-label="Edit the answer"
          aria-describedby={textId}
          title="Edit the answer"
          onClick={onEdit}
        />
      )}
    </div>
  );
}

/** The answer opened for writing in its row. An empty one takes the answer back. */
function AnswerForm({ t, textId }: TechAnswerProps): ReactElement {
  const { changes, saves, done, setUnsaved } = useTechWork();
  const [opened] = useState(t.answer); // somebody else may answer it while this one is written
  const was = opened?.text ?? "";
  const [text, setText] = useState(was);
  const unsaved = text.trim() !== was;
  useEffect(() => setUnsaved(unsaved), [setUnsaved, unsaved]);
  const save = useSubmit(
    async () => {
      await changes.answer(t.id, text.trim());
      done();
    },
    { ready: unsaved && saves },
  );
  const takesBack = unsaved && text.trim() === "";
  return (
    <CellForm save={save} ready={unsaved && saves} button={takesBack ? "Take the answer back" : "Save"}>
      {!save.busy && <AnsweredMeanwhile now={t.answer} opened={opened} />}
      <AutoTextarea
        minRows={2}
        maxRows={MAX_ROWS}
        value={text}
        aria-label="Answer"
        aria-describedby={textId}
        placeholder="What the results show"
        autoFocus
        onChange={(e) => setText(e.target.value)}
      />
    </CellForm>
  );
}

interface AnsweredMeanwhileProps {
  now: TechQuestion["answer"];
  /** The answer the form opened on. */
  opened: TechQuestion["answer"];
}

/** An answer that somebody else gave while this one was being written. */
function AnsweredMeanwhile({ now, opened }: AnsweredMeanwhileProps): ReactElement | null {
  if (!now || now.at === opened?.at) return null;
  return (
    <p className="plan-meta">
      {now.by.name ?? "Somebody"} answered it meanwhile: “{now.text}”
    </p>
  );
}
