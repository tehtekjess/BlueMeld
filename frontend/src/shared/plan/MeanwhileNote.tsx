import { useEffect, useRef, type ReactElement } from "react";
import { Button } from "../ui/Button";
import { MarkedText } from "./bits";
import type { TechChange } from "./techMeanwhile";
import type { Meanwhile } from "./useTechForm";

export interface MeanwhileNoteProps {
  meanwhile: Meanwhile;
  /** Bring in what somebody else saved. */
  onBringIn: () => void;
}

/** What somebody else did with a technical question while it was being edited: nothing that was typed is lost. */
export function MeanwhileNote({ meanwhile, onBringIn }: MeanwhileNoteProps): ReactElement | null {
  if (!meanwhile) return null;
  return (
    <div className="callout callout-warn plan-ed-meanwhile" role="status">
      {meanwhile.kind === "removed" && (
        <p>
          <strong>Somebody removed this technical question</strong> while you were editing it. You can add it again, as
          you have written it here.
        </p>
      )}
      {meanwhile.kind === "changed" && (
        <>
          <p>
            <strong>Somebody changed this technical question</strong> while you were editing it. What you typed is kept.
          </p>
          <Button size="sm" onClick={onBringIn}>
            See what changed
          </Button>
        </>
      )}
      {meanwhile.kind === "seen" && <Seen changes={meanwhile.changes} />}
    </div>
  );
}

/** What somebody else changed, once it is brought in. */
function Seen({ changes }: { changes: readonly TechChange[] }): ReactElement {
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // the button that brought them in is gone, and the focus with it
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="plan-ed-seen" ref={box} tabIndex={-1}>
      <p>
        <strong>Somebody changed this technical question</strong> while you were editing it. Their changes are in here
        now, with yours. Check them, then save.
      </p>
      {changes.length > 0 && (
        <ul>
          {changes.map((c) => (
            <li key={c.id}>
              <span className="plan-q-label">{changeLabel(c)}:</span>{" "}
              <span className="plan-suggestion-text">
                <MarkedText before={c.before} after={c.after} />
              </span>
              {c.yours && <span className="plan-meta"> You changed it too, and yours is kept.</span>}
              {c.out && <span className="plan-meta"> You took it out, so it goes when you save.</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Source", "Source added", "Query or action on EDR removed". */
function changeLabel({ part, before, after, oneOfSeveral }: TechChange): string {
  if (!oneOfSeveral) return part;
  if (before === "") return `${part} added`;
  return after === "" ? `${part} removed` : part;
}
