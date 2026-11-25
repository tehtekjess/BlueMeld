import { useId, useState, type ReactElement } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { toast } from "../toast";
import type { PlanKnown } from "../types";
import { AutoTextarea } from "../ui/AutoTextarea";
import { Button } from "../ui/Button";
import { Confirm } from "../ui/Confirm";
import { Menu } from "../ui/Menu";
import { cx } from "../ui/cx";
import { useSubmit } from "../ui/useSubmit";
import { byWhen } from "./bits";
import type { PlanChanges } from "./data";

/** Where an item comes from, or for an assumption, whether it was ruled out. */
function stateLine(item: PlanKnown): string {
  if (item.ruled_out) return `Ruled out by ${byWhen(item.ruled_out.by, item.ruled_out.at)}`;
  if (item.source) return item.source;
  return item.kind === "fact" ? "No source yet" : "Nothing tests it yet";
}

/** One fact or assumption: its words, who added it, its source or state, and what can be done with it. */
export function KnownRow({ item, changes }: { item: PlanKnown; changes: PlanChanges }): ReactElement {
  const textId = useId();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  if (editing)
    return (
      <li className="plan-know-item editing">
        <KnownEditor item={item} changes={changes} onDone={() => setEditing(false)} />
      </li>
    );
  return (
    <li className={cx("plan-know-item", item.ruled_out && "ruled-out")}>
      <div className="plan-know-main">
        <div className="plan-know-text" id={textId}>
          {item.text}
        </div>
        <div className="plan-meta">
          {byWhen(item.by, item.at)} · {stateLine(item)}
        </div>
      </div>
      {item.kind === "fact" && !item.source && (
        <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setEditing(true)}>
          Add a source
        </Button>
      )}
      <KnownActions
        item={item}
        changes={changes}
        describedBy={textId}
        onEdit={() => setEditing(true)}
        onRemove={() => setRemoving(true)}
      />
      {removing && (
        <Confirm
          title={item.kind === "fact" ? "Remove this fact?" : "Remove this assumption?"}
          body={item.text}
          confirmLabel="Remove"
          danger
          onConfirm={async () => {
            await changes.removeKnown(item.id);
            toast(item.kind === "fact" ? "Fact removed" : "Assumption removed");
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </li>
  );
}

interface KnownActionsProps {
  item: PlanKnown;
  changes: PlanChanges;
  describedBy: string;
  onEdit: () => void;
  onRemove: () => void;
}

/** Edit, rule an assumption out (or take that back), and remove. */
function KnownActions({ item, changes, describedBy, onEdit, onRemove }: KnownActionsProps): ReactElement {
  const ruleOut = useSubmit(async () => {
    await changes.editKnown(item.id, { ruled_out: !item.ruled_out });
    toast(item.ruled_out ? "No longer ruled out" : "Assumption ruled out");
  });
  return (
    <Menu
      align="right"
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
          <button
            type="button"
            onClick={() => {
              close();
              onEdit();
            }}
          >
            Edit
          </button>
          {item.kind === "assumption" && (
            <button
              type="button"
              onClick={() => {
                close();
                void ruleOut.submit();
              }}
            >
              {item.ruled_out ? "It is not ruled out" : "Rule it out"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              close();
              onRemove();
            }}
          >
            Remove…
          </button>
        </>
      )}
    </Menu>
  );
}

/** A fact or assumption opened for editing: its words and its source. */
function KnownEditor({ item, changes, onDone }: { item: PlanKnown; changes: PlanChanges; onDone: () => void }) {
  const [text, setText] = useState(item.text);
  const [source, setSource] = useState(item.source);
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
    <div className="col plan-know-editor">
      <AutoTextarea minRows={2} value={text} aria-label={what} onChange={(e) => setText(e.target.value)} />
      <input
        className="input"
        value={source}
        placeholder="Source (optional): a log, a report, an answer"
        aria-label="Source"
        onChange={(e) => setSource(e.target.value)}
      />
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
