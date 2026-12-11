import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { toast } from "../toast";
import type { PlanKnown, PlanKnownQuestion } from "../types";
import { ActionMenu } from "../ui/ActionMenu";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Confirm } from "../ui/Confirm";
import { Field } from "../ui/Field";
import { cx } from "../ui/cx";
import { useSubmit } from "../ui/useSubmit";
import { byWhen } from "./bits";
import type { PlanChanges } from "./data";
import type { QuestionStanding } from "./questions";
import { TestOfAssumption } from "./TestOfAssumption";

/** What the editor opens on: the whole item, or straight to its source. */
type Editing = "item" | "source" | null;

export interface KnownRowProps {
  item: PlanKnown;
  changes: PlanChanges;
  /** Whether the reader changes the plan directly; anyone else suggests. */
  decides: boolean;
  /** Turn an assumption into a question; none until the plan's lists have loaded. */
  onAsk: ((item: PlanKnown) => void) | undefined;
  /** Where the question that tests an assumption stands. */
  standing: (q: PlanKnownQuestion) => QuestionStanding;
  /** It was just added here: it shows marked for a moment. */
  fresh: boolean;
}

/** One fact or assumption: its words, who added it, its source or that it was ruled out, the question that tests an
 * assumption, and what can be done. */
export function KnownRow({ item, changes, decides, onAsk, standing, fresh }: KnownRowProps): ReactElement {
  const textId = useId();
  const [editing, setEditing] = useState<Editing>(null);
  const [removing, setRemoving] = useState(false);
  if (editing)
    return (
      <li className="plan-know-item editing" data-keeps-focus={item.id}>
        <KnownEditor item={item} changes={changes} focusSource={editing === "source"} onDone={() => setEditing(null)} />
      </li>
    );
  return (
    <li className={cx("plan-know-item", item.ruled_out && "ruled-out", fresh && "fresh")} data-keeps-focus={item.id}>
      <div className="plan-know-main">
        <div className="plan-know-text" id={textId} tabIndex={-1}>
          {item.text}
        </div>
        <KnownMeta item={item} onAddSource={() => setEditing("source")}>
          {item.kind === "assumption" && (
            <TestOfAssumption
              item={item}
              decides={decides}
              textId={textId}
              onAsk={onAsk && (() => onAsk(item))}
              standing={standing}
            />
          )}
        </KnownMeta>
      </div>
      <KnownActions
        item={item}
        changes={changes}
        describedBy={textId}
        onEdit={() => setEditing("item")}
        onRemove={() => setRemoving(true)}
      />
      {removing && <RemoveConfirm item={item} changes={changes} onClose={() => setRemoving(false)} />}
    </li>
  );
}

interface KnownMetaProps {
  item: PlanKnown;
  onAddSource: () => void;
  /** What tests an assumption. */
  children: ReactNode;
}

/** Who added it and when; who ruled it out, or where it comes from. */
function saidOf(item: PlanKnown): string {
  const missing = item.kind === "fact" ? "No source yet" : "";
  const then = item.ruled_out ? `ruled out by ${byWhen(item.ruled_out.by, item.ruled_out.at)}` : item.source || missing;
  return [byWhen(item.by, item.at), then].filter(Boolean).join(" · ");
}

/** Who added it and when, then its source, or "No source yet · Add one" for a fact without one; for an assumption
 * ruled out, who ruled it out; and what tests an assumption. */
function KnownMeta({ item, onAddSource, children }: KnownMetaProps): ReactElement {
  return (
    <div className="plan-meta plan-know-meta">
      {item.ruled_out && <span className="badge">Ruled out</span>}
      <span>{saidOf(item)}</span>
      {item.kind === "fact" && !item.source && (
        <>
          <span aria-hidden>·</span>
          <button type="button" className="plan-link-button" onClick={onAddSource}>
            Add one
          </button>
        </>
      )}
      {children}
    </div>
  );
}

function RemoveConfirm({ item, changes, onClose }: { item: PlanKnown; changes: PlanChanges; onClose: () => void }) {
  const fact = item.kind === "fact";
  return (
    <Confirm
      title={fact ? "Remove this fact?" : "Remove this assumption?"}
      body={
        <>
          <p>{item.text}</p>
          <p className="plan-meta">
            {fact
              ? "It is removed for the whole team."
              : "It is removed for the whole team. To keep it on record as wrong, rule it out instead."}
          </p>
        </>
      }
      confirmLabel="Remove"
      danger
      onConfirm={async () => {
        await changes.removeKnown(item.id);
        toast(fact ? "Fact removed" : "Assumption removed");
      }}
      onClose={onClose}
    />
  );
}

interface KnownActionsProps {
  item: PlanKnown;
  changes: PlanChanges;
  describedBy: string;
  onEdit: () => void;
  onRemove: () => void;
}

/** Edit, rule an assumption out (or take that back), and remove; the menu opens above its button when there is no
 * room below. */
function KnownActions({ item, changes, describedBy, onEdit, onRemove }: KnownActionsProps): ReactElement {
  const ruleOut = useSubmit(async () => {
    await changes.editKnown(item.id, { ruled_out: !item.ruled_out });
    toast(item.ruled_out ? "No longer ruled out" : "Assumption ruled out");
  });
  const ruleOutAction = {
    label: item.ruled_out ? "It is not ruled out" : "Rule it out",
    onPick: () => void ruleOut.submit(),
  };
  return (
    <ActionMenu
      button={{
        icon: <MoreHorizontal size={15} />,
        label: "More actions",
        describedBy,
        size: "sm",
        variant: "ghost",
      }}
      placement="fixed"
      groups={[
        {
          actions: [
            { label: "Edit", onPick: onEdit },
            ...(item.kind === "assumption" ? [ruleOutAction] : []),
            { label: "Remove…", onPick: onRemove },
          ],
        },
      ]}
    />
  );
}

interface KnownEditorProps {
  item: PlanKnown;
  changes: PlanChanges;
  /** Opened to add a source: the cursor goes there. */
  focusSource: boolean;
  onDone: () => void;
}

/** A fact or assumption opened for editing, its words and its source, scrolled into view. */
function KnownEditor({ item, changes, focusSource, onDone }: KnownEditorProps): ReactElement {
  const [text, setText] = useState(item.text);
  const [source, setSource] = useState(item.source);
  const box = useRef<HTMLDivElement | null>(null);
  const sourceField = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
    if (focusSource) sourceField.current?.focus();
  }, [focusSource]);
  const ready = text.trim() !== "" && (text.trim() !== item.text || source.trim() !== item.source);
  const save = useSubmit(
    async () => {
      await changes.editKnown(item.id, { text: text.trim(), source: source.trim() });
      onDone();
    },
    { ready },
  );
  const what = item.kind === "fact" ? "Fact" : "Assumption";
  return (
    <div className="col plan-know-editor" ref={box}>
      <AutoTextarea minRows={2} value={text} aria-label={what} onChange={(e) => setText(e.target.value)} />
      <Field label={focusSource ? "Source" : "Source (optional)"}>
        <input
          ref={sourceField}
          className="input"
          value={source}
          placeholder="A log, a report, an answer"
          onChange={(e) => setSource(e.target.value)}
        />
      </Field>
      <div className="plan-row-actions">
        <Button size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
          Save
        </Button>
      </div>
    </div>
  );
}
