// A small "Tag" button over a text selection inside the stream's cards.
import { useEffect, useState, type ReactElement, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Tag } from "lucide-react";
import { KeyHint } from "@shared/ui/KeyHint";

/** Where the pill sits: just right of the selection's end and above it, kept on screen. */
const PILL = Object.freeze({ gapPx: 4, widthPx: 76, edgePx: 4, risePx: 30 });

export interface SelectionPillProps {
  /** Only selections inside this element (the stream) get a pill. */
  within: RefObject<HTMLElement | null>;
  onTag: () => void;
}

/** The current text selection, when there is one with visible text. */
function activeRange(): Range | null {
  const s = window.getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  return s.toString().trim() ? s.getRangeAt(0) : null;
}

/** The range lies in a card body inside `within`, and not in a text field. */
function inCardBody(range: Range, within: HTMLElement | null): boolean {
  const node = range.commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el || !within?.contains(el)) return false;
  return !!el.closest(".bcard-body") && !el.closest("textarea, input");
}

function pillPosition(range: Range): { left: number; top: number } {
  const r = range.getBoundingClientRect();
  return {
    left: Math.min(r.right + PILL.gapPx, window.innerWidth - PILL.widthPx),
    top: Math.max(PILL.edgePx, r.top - PILL.risePx),
  };
}

export function SelectionPill({ within, onTag }: SelectionPillProps): ReactElement | null {
  const [rect, setRect] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const update = (): void => {
      const range = activeRange();
      setRect(range && inCardBody(range, within.current) ? pillPosition(range) : null);
    };
    const hide = (): void => setRect(null);
    document.addEventListener("selectionchange", update);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("scroll", hide, true);
    };
  }, [within]);
  if (!rect) return null;
  return createPortal(
    <button
      type="button"
      className="tag-pill"
      style={{ left: rect.left, top: rect.top }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onTag}
      title="Tag the selection (I)"
    >
      <Tag size={12} /> Tag <KeyHint k="I" />
    </button>,
    document.body,
  );
}
