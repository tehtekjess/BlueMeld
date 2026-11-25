import { useEffect, useId, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "./Button";
import { cx } from "./cx";
import { useEscapeLayer } from "./escapeLayer";

/** A dialog over the page, closed by Escape, the close button or a click outside. With `initialFocus`, its
 * first field takes the focus when it opens; a dialog with no field (a confirmation) takes it itself, unless its content
 * already gave it to one of its controls, so keys no longer reach what is behind it. When it closes, the focus goes
 * back to what had it when it opened (see `useFocusBack`). */
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  initialFocus = true,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  initialFocus?: boolean;
}): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  const titleId = useId(); // the heading names the dialog, for screen readers and getByRole
  const focusOnOpen = useRef(initialFocus); // read once: the focus moves when the dialog opens only
  useEscapeLayer(onClose);
  useFocusBack(ref);
  useEffect(() => {
    const dialog = ref.current;
    if (!focusOnOpen.current || !dialog) return;
    const field = dialog.querySelector<HTMLElement>("input, textarea, select, [autofocus]");
    if (field) field.focus();
    else if (!dialog.contains(document.activeElement)) dialog.focus();
  }, []);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={cx("modal", wide && "modal-wide")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={ref}
      >
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <Button variant="ghost" size="sm" icon={<X size={16} />} onClick={onClose} aria-label="Close" />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Give the focus back, when the dialog closes, to what had it when the dialog opened: the button that opened it,
 * usually. Only when the focus would otherwise be lost (still in the dialog, or on the page itself), and only to
 * something still on the page: a caller that moved the focus on purpose keeps it there. */
function useFocusBack(dialog: { current: HTMLElement | null }): void {
  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const box = dialog.current;
    return () => {
      const now = document.activeElement;
      const lost = !now || now === document.body || (box?.contains(now) ?? false);
      if (lost && opener?.isConnected) opener.focus();
    };
  }, [dialog]);
}
