import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { cx } from "../ui/cx";
import { useOutsidePress } from "../ui/useOutsidePress";
import { TypeFinder, type TypedValue } from "./TypeFinder";
import "./typemenu.css";

/** Where the popover goes, in pixels: it opens upward when this much room is missing below. */
const POPOVER_PX = {
  /** The room the popover needs below (or above) its anchor. */
  height: 400,
  width: 330,
  /** The smallest gap to the window's left edge. */
  edge: 8,
  /** The gap between the anchor and the popover. */
  gap: 6,
} as const;

/** The type finder in a popover next to `anchor`. */
export function TypeMenu({
  anchor,
  value,
  current,
  types,
  onPick,
  onClose,
}: {
  anchor: HTMLElement;
  value: string;
  current?: { type: string; subtype: string | null };
  types?: string[];
  onPick: (v: TypedValue) => void;
  onClose: () => void;
}): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, up: false });

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const up = r.bottom + POPOVER_PX.height > window.innerHeight && r.top > POPOVER_PX.height;
    setPos({
      left: Math.max(POPOVER_PX.edge, Math.min(r.left, window.innerWidth - POPOVER_PX.width)),
      top: up ? r.top - POPOVER_PX.gap : r.bottom + POPOVER_PX.gap,
      up,
    });
  }, [anchor]);
  useOutsidePress([box, anchor], onClose);

  return createPortal(
    <div
      ref={box}
      className={cx("tmn", pos.up && "up")}
      style={{ left: pos.left, top: pos.top }}
      role="dialog"
      aria-label={`Type of ${value}`}
    >
      <div className="tmn-head">
        <span className="tiny muted">Type of</span> <span className="mono ellipsis">{value}</span>
      </div>
      <TypeFinder
        value={value}
        current={current}
        types={types}
        onPick={(v) => {
          onPick(v);
          onClose();
        }}
        onCancel={onClose}
      />
    </div>,
    document.body,
  );
}
