import { useState, type ReactElement, type ReactNode } from "react";
import { errorText } from "../api";
import { AutoTextarea } from "./AutoTextarea";
import { Button } from "./Button";
import { Modal } from "./Modal";

/**
 * A confirmation dialog. `requireText` shows a box that must be filled (its value is the placeholder);
 * `optionalText` shows a box that may stay empty. If `onConfirm` throws, the dialog stays open and
 * shows the error, so callers should let errors propagate instead of catching them.
 */
export function Confirm({
  title,
  body,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger,
  onConfirm,
  onClose,
  requireText,
  optionalText,
}: {
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  /** What the button that closes it says, where "Cancel" could mean either choice ("Keep editing"). */
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: (text: string) => Promise<void> | void;
  onClose: () => void;
  requireText?: string;
  optionalText?: string;
}): ReactElement {
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const placeholder = requireText ?? optionalText;
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{cancelLabel}</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            busy={busy}
            disabled={requireText !== undefined && !text.trim()}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm(text);
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div>{body}</div>
      {placeholder !== undefined && (
        <AutoTextarea placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} minRows={3} />
      )}
      {error && (
        <div className="callout callout-danger" role="alert" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}
    </Modal>
  );
}
