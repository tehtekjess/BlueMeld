// The board's title, renamed in place by a double-click.
import { useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { toastError } from "@shared/toast";

export interface BoardTitleProps {
  title: string;
  editable: boolean;
  /** Called with the edited text, when it is not blank and changed, as the field loses focus (also on
   * Enter). It rejects when the rename was not saved: the field then stays open with the typed text. */
  onSave: (value: string) => Promise<void>;
}

/** Enter saves (by leaving the field); Escape puts the old title back and leaves without saving. */
function onTitleKey(e: KeyboardEvent<HTMLInputElement>, title: string): void {
  if (e.key === "Enter") {
    e.currentTarget.blur();
    return;
  }
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  e.currentTarget.value = title;
  e.currentTarget.blur();
}

/** The rename box. A blank or unchanged title closes it without saving; otherwise it closes once the
 * rename is saved. A failure is toasted and leaves it open with the typed text, marked "Not saved", to
 * try again (Enter, or leaving it) or cancel (Escape). */
function TitleInput({
  title,
  onSave,
  onDone,
}: {
  title: string;
  onSave: BoardTitleProps["onSave"];
  onDone: () => void;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLInputElement | null>(null);
  const save = async (value: string): Promise<void> => {
    if (!value.trim() || value === title) {
      onDone();
      return;
    }
    try {
      await onSave(value);
    } catch (e) {
      toastError(e);
      setFailed(true);
      return;
    }
    setFailed(false);
    // typed on while it saved: the box stays, and leaving it saves that too
    if (box.current && box.current.value !== value) return;
    onDone();
  };
  return (
    <>
      <input
        ref={box}
        className="input title-input"
        autoFocus
        defaultValue={title}
        aria-label="Title"
        aria-invalid={failed || undefined}
        onBlur={(e) => void save(e.target.value)}
        onKeyDown={(e) => onTitleKey(e, title)}
      />
      {failed && <span className="badge badge-danger">Not saved</span>}
    </>
  );
}

export function BoardTitle({ title, editable, onSave }: BoardTitleProps): ReactElement {
  const [editing, setEditing] = useState(false);
  if (editing && editable) return <TitleInput title={title} onSave={onSave} onDone={() => setEditing(false)} />;
  return (
    <h1
      className="board-title"
      onDoubleClick={() => editable && setEditing(true)}
      title={editable ? "Double-click to rename" : undefined}
    >
      {title}
    </h1>
  );
}
