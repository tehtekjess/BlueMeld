// The system panel's drawer chrome: a labelled dialog on the right with a close button.
import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { useEscapeLayer } from "@shared/ui/escapeLayer";

export interface DrawerProps {
  /** The dialog's accessible name. */
  label: string;
  onClose: () => void;
  /** The header's content, beside the close button. */
  head: ReactNode;
  children: ReactNode;
}

/** The element focus returns to when the drawer closes (a button, a map node, a table row). */
function focusTarget(el: Element | null): HTMLElement | SVGElement | null {
  return el instanceof HTMLElement || el instanceof SVGElement ? el : null;
}

/** Drawer chrome: focus moves in on open and back on close. Esc closes it as an escape layer, so a
 * dialog or menu opened over it (the map's right-click menu included) closes first. */
export function Drawer({ label, onClose, head, children }: DrawerProps): ReactElement {
  const ref = useRef<HTMLElement | null>(null);
  const opener = useRef(focusTarget(document.activeElement));
  useEscapeLayer(onClose);
  useEffect(() => {
    const prev = opener.current;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    return () => {
      if (prev && document.contains(prev)) prev.focus();
    };
  }, []);
  return createPortal(
    <aside className="sys-drawer" role="dialog" aria-label={label} tabIndex={-1} ref={ref}>
      <header className="sys-drawer-head">
        <div className="grow" style={{ minWidth: 0 }}>
          {head}
        </div>
        <Button variant="ghost" size="sm" icon={<X size={16} />} onClick={onClose} aria-label="Close panel" />
      </header>
      <div className="sys-drawer-body">{children}</div>
    </aside>,
    document.body,
  );
}
