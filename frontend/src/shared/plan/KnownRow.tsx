import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { MoreHorizontal } from "lucide-react";
import { toast } from "../toast";
import type { PlanKnown } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Confirm } from "../ui/Confirm";
import { Field } from "../ui/Field";
import { Menu } from "../ui/Menu";
import { cx } from "../ui/cx";
import { useSubmit } from "../ui/useSubmit";
import { byWhen } from "./bits";
import type { PlanChanges } from "./data";

/** Where an item comes from; for an assumption, that nothing tests it yet. */
function sourceLine(item: PlanKnown): string {
  if (item.source) return item.source;
  return item.kind === "fact" ? "No source yet" : "Nothing tests it yet";
}

/** What the editor opens on: the whole item, or straight to its source. */
type Editing = "item" | "source" | null;

export interface KnownRowProps {
  item: PlanKnown;
  changes: PlanChanges;
  /** It was just added here: it shows marked for a moment. */
  fresh: boolean;
}

/** One fact or assumption: its words, who added it, its source or that it was ruled out, and what can be done. */
export function KnownRow({ item, changes, fresh }: KnownRowProps): ReactElement {
  const textId = useId();
  const [editing, setEditing] = useState<Editing>(null);
  const [removing, setRemoving] = useState(false);
  if (editing)
    return (
      <li className="plan-know-item editing">
        <KnownEditor item={item} changes={changes} focusSource={editing === "source"} onDone={() => setEditing(null)} />
      </li>
    );
  return (
    <li className={cx("plan-know-item", item.ruled_out && "ruled-out", fresh && "fresh")}>
      <div className="plan-know-main">
        <div className="plan-know-text" id={textId}>
          {item.text}
        </div>
        <KnownMeta item={item} onAddSource={() => setEditing("source")} />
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

/** Who added it and when, then its source, or "No source yet · Add one" for a fact without one; for an assumption
 * ruled out, who ruled it out. */
function KnownMeta({ item, onAddSource }: { item: PlanKnown; onAddSource: () => void }): ReactElement {
  return (
    <div className="plan-meta plan-know-meta">
      {item.ruled_out && <span className="badge">Ruled out</span>}
      <span>
        {byWhen(item.by, item.at)}
        {item.ruled_out ? ` · ruled out by ${byWhen(item.ruled_out.by, item.ruled_out.at)}` : ` · ${sourceLine(item)}`}
      </span>
      {item.kind === "fact" && !item.source && (
        <>
          <span aria-hidden>·</span>
          <button type="button" className="plan-link-button" onClick={onAddSource}>
            Add one
          </button>
        </>
      )}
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
  const pick = (close: () => void, act: () => void) => () => {
    close();
    act();
  };
  return (
    <Menu
      align="right"
      placement="fixed"
      trigger={(open, isOpen) => (
        <Button
          size="sm"
          variant="ghost"
          icon={<MoreHorizontal size={15} />}
          aria-label="More actions"
          aria-describedby={describedBy}
          aria-expanded={isOpen}
          onClick={open}
        />
      )}
    >
      {(close) => (
        <>
          <button type="button" onClick={pick(close, onEdit)}>
            Edit
          </button>
          {item.kind === "assumption" && (
            <button type="button" onClick={pick(close, () => void ruleOut.submit())}>
              {item.ruled_out ? "It is not ruled out" : "Rule it out"}
            </button>
          )}
          <button type="button" onClick={pick(close, onRemove)}>
            Remove…
          </button>
        </>
      )}
    </Menu>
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
