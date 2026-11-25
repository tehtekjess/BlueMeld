import { useState, type ReactElement } from "react";
import { useLabels, useMe } from "../auth";
import { plural } from "../format";
import { toast } from "../toast";
import type { PlanTop } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { useSubmit } from "../ui/useSubmit";
import { SuggestionNote, byWhen } from "./bits";
import { ClampedText } from "./ClampedText";
import type { PlanChanges, PlanKey } from "./data";
import { PlanBlock } from "./PlanBlock";
import { TheoryVersions } from "./TheoryVersions";

/** The editor's height in lines: it opens this tall, and grows to the most before it scrolls. */
const EDITOR_ROWS = { min: 6, max: 40 } as const;
/** The editor grows to this share of the window's height at most, so its buttons stay on screen. */
const EDITOR_SHARE_OF_WINDOW = 0.6;
/** A line of the editor's text, in pixels: its line height at the body size. */
const EDITOR_LINE_PX = 22;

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
  const [history, setHistory] = useState(false);
  const theory = top.theory;
  const change = top.decides ? "Change" : "Suggest a change";
  return (
    <PlanBlock
      id="theory"
      title="Working theory"
      className="plan-theory"
      summary={theory && <TheorySummary top={top} onHistory={() => setHistory(true)} />}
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
        <TheoryEditor top={top} changes={changes} onDone={() => setEditing(false)} />
      ) : (
        <TheoryBody top={top} changes={changes} onWrite={() => setEditing(true)} />
      )}
      {history && <TheoryVersions planKey={planKey} wsId={wsId} onClose={() => setHistory(false)} />}
    </PlanBlock>
  );
}

/** Who wrote the working theory and when, and its earlier versions. */
function TheorySummary({ top, onHistory }: { top: PlanTop; onHistory: () => void }): ReactElement | null {
  if (!top.theory) return null;
  return (
    <>
      {byWhen(top.theory.by, top.theory.at)}
      {top.earlier > 0 && (
        <>
          {" · "}
          <button type="button" className="plan-link-button" onClick={onHistory}>
            {plural(top.earlier, "earlier version")}
          </button>
        </>
      )}
    </>
  );
}

/** The theory, and beside it on a wide screen (under it on a narrow one) a change waiting for approval. */
function TheoryBody({ top, changes, onWrite }: { top: PlanTop; changes: PlanChanges; onWrite: () => void }) {
  const theory = top.theory;
  return (
    <div className={cx("plan-theory-cols", top.suggestion && "with-change")}>
      <div className="plan-theory-main">
        {theory ? (
          <ClampedText text={theory.text} className="plan-theory-text" />
        ) : (
          <NoTheory decides={top.decides} waiting={!!top.suggestion} onWrite={onWrite} />
        )}
      </div>
      {top.suggestion && (
        <SuggestionNote
          s={top.suggestion}
          current={theory?.text}
          decides={top.decides}
          onApprove={changes.approve}
          onDecline={changes.decline}
          onWithdraw={changes.withdraw}
        />
      )}
    </div>
  );
}

/** No working theory yet: one line on what to write, and the page's first action. */
function NoTheory({ decides, waiting, onWrite }: { decides: boolean; waiting: boolean; onWrite: () => void }) {
  return (
    <div className="plan-empty-line">
      <p className="plan-none">
        No working theory yet. Write down what the team thinks is happening, even if it is a guess; it changes as the
        answers come in.
      </p>
      {!waiting && (
        <Button variant="primary" size="sm" onClick={onWrite}>
          {decides ? "Write the working theory" : "Suggest a working theory"}
        </Button>
      )}
    </div>
  );
}

/** The change of the reader's own that is waiting, if one is: the editor opens on it. */
function ownSuggestion(top: PlanTop, userId: string): PlanTop["suggestion"] {
  return top.suggestion?.by.id === userId ? top.suggestion : null;
}

/** What saving does, said under the editor; until the words change, what to do first. */
function editorNote(decides: boolean, ready: boolean, labels: { management: string; intel_cell: string }): string {
  if (!ready) return decides ? "Change the words to save them." : "Change the words to send them.";
  return decides
    ? "It changes the plan at once; the version it replaces is kept."
    : `${labels.management} or the ${labels.intel_cell} approves it before it replaces the working theory.`;
}

/** How many lines the editor may grow to in this window. */
function editorMaxRows(): number {
  const fit = Math.floor((window.innerHeight * EDITOR_SHARE_OF_WINDOW) / EDITOR_LINE_PX);
  return Math.max(EDITOR_ROWS.min, Math.min(EDITOR_ROWS.max, fit));
}

/** The working theory opened for writing: saved at once by someone who decides, sent for approval by anyone else. A
 * change of one's own already waiting opens here, and the new one takes its place. */
function TheoryEditor({ top, changes, onDone }: { top: PlanTop; changes: PlanChanges; onDone: () => void }) {
  const labels = useLabels();
  const own = ownSuggestion(top, useMe().user.id);
  const start = (own ?? top.theory)?.text ?? "";
  const [text, setText] = useState(start);
  const [maxRows] = useState(editorMaxRows);
  const ready = text.trim() !== "" && text.trim() !== start.trim();
  const save = useSubmit(
    async () => {
      await changes.writeTheory(text.trim());
      toast(top.decides ? "Working theory saved" : "Sent for approval");
      onDone();
    },
    { ready },
  );
  const notes = [
    own ? "This replaces your change that is waiting for approval." : "",
    editorNote(top.decides, ready, labels),
  ];
  return (
    <div className="col plan-theory-editor">
      <AutoTextarea
        minRows={EDITOR_ROWS.min}
        maxRows={maxRows}
        value={text}
        aria-label="Working theory"
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void save.submit();
        }}
      />
      <p className="plan-meta">{notes.filter((n) => n !== "").join(" ")}</p>
      <div className="plan-theory-editor-foot">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
          {top.decides ? "Save" : "Send for approval"}
        </Button>
      </div>
    </div>
  );
}
