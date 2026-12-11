// A drawer: a panel on the right, over the page and under the top bar, that leaves the page beside it usable (no
// overlay, so a dialog opened from it dims both). The focus moves in when it opens and back to what opened it when it
// closes (`useFocusBack`), and Escape closes it as the topmost layer.
import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "./Button";
import { cx } from "./cx";
import { useEscapeLayer } from "./escapeLayer";
import { useFocusBack } from "./useFocusBack";

export interface DrawerProps {
  /** The drawer's accessible name. */
  label: string;
  /** Its heading: a title, and anything that goes beside it (a badge). */
  head: ReactNode;
  onClose: () => void;
  /** A class of the feature's, for what it lays out inside. */
  className?: string;
  children: ReactNode;
}

/** The drawer's frame: its heading with a close button, and its content, which scrolls. */
export function Drawer({ label, head, onClose, className, children }: DrawerProps): ReactElement {
  const ref = useRef<HTMLElement | null>(null);
  useEscapeLayer(onClose);
  useFocusBack(ref);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return createPortal(
    <aside className={cx("side-drawer", className)} role="dialog" aria-label={label} tabIndex={-1} ref={ref}>
      <header className="side-drawer-head">
        <div className="side-drawer-title">{head}</div>
        <Button variant="ghost" size="sm" icon={<X size={16} />} onClick={onClose} aria-label={`Close ${label}`} />
      </header>
      <div className="side-drawer-body">{children}</div>
    </aside>,
    document.body,
  );
}
