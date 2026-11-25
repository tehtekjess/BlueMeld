import { useState, type ReactElement } from "react";
import { Lightbulb } from "lucide-react";
import { useLabels } from "../auth";
import { plural } from "../format";
import { toast } from "../toast";
import type { PlanTop } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Empty } from "../ui/Empty";
import { cx } from "../ui/cx";
import { useSubmit } from "../ui/useSubmit";
import { SuggestionNote, byWhen } from "./bits";
import type { PlanChanges, PlanKey } from "./data";
import { PlanBlock } from "./PlanBlock";
import { TheoryVersions } from "./TheoryVersions";

/** Past this many characters the theory is cut to three lines, with Show more. */
const LONG_THEORY_CHARS = 320;

export interface WorkingTheoryProps {
  top: PlanTop;
  changes: PlanChanges;
  planKey: PlanKey;
  wsId: string;
}

/** The working theory: the team's account of what is happening, its earlier versions, and a change waiting for
 * approval. Management and the Intel cell change it; anyone else suggests a change. */
export function WorkingTheory({ top, changes, planKey, wsId }: WorkingTheoryProps): ReactElement {
  const [editing, setEditing] = useState(false);
  const theory = top.theory;
  const change = top.decides ? "Change" : "Suggest a change";
  return (
    <PlanBlock
      id="theory"
      title="Working theory"
      className="plan-theory"
      summary={theory ? byWhen(theory.by, theory.at) : "Not written yet"}
      actions={
        theory &&
        !editing && (
          <Button size="sm" onClick={() => setEditing(true)}>
            {change}
          </Button>
        )
      }
    >
      {editing ? (
        <TheoryEditor
          start={theory?.text ?? ""}
          decides={top.decides}
          changes={changes}
          onDone={() => setEditing(false)}
        />
      ) : (
        <TheoryBody top={top} changes={changes} planKey={planKey} wsId={wsId} onWrite={() => setEditing(true)} />
      )}
    </PlanBlock>
  );
}

function TheoryBody({ top, changes, planKey, wsId, onWrite }: WorkingTheoryProps & { onWrite: () => void }) {
  const [whole, setWhole] = useState(false);
  const [history, setHistory] = useState(false);
  const theory = top.theory;
  const long = (theory?.text.length ?? 0) > LONG_THEORY_CHARS;
  return (
    <>
      {theory ? (
        <p className={cx("plan-theory-text", long && !whole && "clamped")}>{theory.text}</p>
      ) : (
        <NoTheory decides={top.decides} waiting={!!top.suggestion} onWrite={onWrite} />
      )}
      <TheoryFoot
        long={long}
        whole={whole}
        earlier={top.earlier}
        onWhole={() => setWhole(!whole)}
        onHistory={() => setHistory(true)}
      />
      {top.suggestion && (
        <SuggestionNote
          s={top.suggestion}
          decides={top.decides}
          onApprove={changes.approve}
          onDecline={changes.decline}
        />
      )}
      {history && <TheoryVersions planKey={planKey} wsId={wsId} onClose={() => setHistory(false)} />}
    </>
  );
}

interface TheoryFootProps {
  long: boolean;
  whole: boolean;
  earlier: number;
  onWhole: () => void;
  onHistory: () => void;
}

/** Show more for a long theory, and its earlier versions. */
function TheoryFoot({ long, whole, earlier, onWhole, onHistory }: TheoryFootProps): ReactElement | null {
  if (!long && earlier === 0) return null;
  return (
    <div className="plan-theory-foot">
      {long && (
        <Button size="sm" variant="ghost" aria-expanded={whole} onClick={onWhole}>
          {whole ? "Show less" : "Show more"}
        </Button>
      )}
      {earlier > 0 && (
        <Button size="sm" variant="ghost" onClick={onHistory}>
          {plural(earlier, "earlier version")}
        </Button>
      )}
    </div>
  );
}

function NoTheory({ decides, waiting, onWrite }: { decides: boolean; waiting: boolean; onWrite: () => void }) {
  const write = decides ? "Write the working theory" : "Suggest a working theory";
  return (
    <Empty
      icon={<Lightbulb size={24} />}
      title="No working theory yet"
      action={
        !waiting && (
          <Button size="sm" onClick={onWrite}>
            {write}
          </Button>
        )
      }
    >
      Write down what the team thinks is happening, even if it is a guess. It changes as the answers come in.
    </Empty>
  );
}

interface TheoryEditorProps {
  start: string;
  decides: boolean;
  changes: PlanChanges;
  onDone: () => void;
}

/** The working theory opened for writing: saved at once by someone who decides, suggested by anyone else. */
function TheoryEditor({ start, decides, changes, onDone }: TheoryEditorProps): ReactElement {
  const labels = useLabels();
  const [text, setText] = useState(start);
  const ready = text.trim() !== "" && text.trim() !== start.trim();
  const save = useSubmit(
    async () => {
      await changes.writeTheory(text.trim());
      toast(decides ? "Working theory saved" : "Change suggested: it waits for approval");
      onDone();
    },
    { ready },
  );
  return (
    <div className="col plan-theory-editor">
      <AutoTextarea
        minRows={3}
        value={text}
        aria-label="Working theory"
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void save.submit();
        }}
      />
      <div className="plan-theory-editor-foot">
        <span className="plan-meta grow">
          {decides
            ? "It changes the plan at once; the version it replaces is kept."
            : `${labels.management} or the ${labels.intel_cell} approves it before it replaces the working theory.`}
        </span>
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
          {decides ? "Save" : "Suggest"}
        </Button>
      </div>
    </div>
  );
}
