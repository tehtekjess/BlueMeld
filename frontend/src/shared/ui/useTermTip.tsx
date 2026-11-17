// A glossary term's tooltip, for an inline `Term` or for a control that already does something (a tab, a
// quick-bar button, a tag-menu row). It opens a moment after the mouse rests on its trigger, at once on keyboard
// focus, and on a tap (a touch toggles it); it closes on Escape (as the topmost escape layer), on blur, on a press
// elsewhere, and when the pointer leaves the trigger and the tooltip.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type RefCallback,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useGlossary, type GlossaryEntry, type TermId } from "../glossary";
import { useEscapeLayer } from "./escapeLayer";
import { placeTip, type TipPlacement } from "./tipPlacement";
import { useOutsidePress } from "./useOutsidePress";

/** How long the mouse rests on a trigger before its tooltip opens. */
export const TIP_OPEN_DELAY_MS = 300;
/** How long the tooltip stays once the mouse leaves, so the mouse can move onto it. */
export const TIP_CLOSE_DELAY_MS = 120;

/** What the trigger element takes: spread them on it. */
export interface TipTriggerProps {
  ref: RefCallback<HTMLElement>;
  "aria-describedby": string | undefined;
  onPointerDown: (e: ReactPointerEvent) => void;
  onPointerEnter: (e: ReactPointerEvent) => void;
  onPointerLeave: (e: ReactPointerEvent) => void;
  onFocus: () => void;
  onBlur: () => void;
}

export interface TermTip {
  /** The term's entry, in the organization's labels; null without a term. */
  entry: GlossaryEntry | null;
  trigger: TipTriggerProps;
  /** The open tooltip (in a portal, so no container clips it and nothing moves), or null. */
  tooltip: ReactElement | null;
  /** For a trigger whose click does nothing else (`Term`): a mouse click opens it; a tap or Enter toggles it. */
  onClick: () => void;
}

/** One pending open or close at a time; none outlives the component. */
function useDelay(): { after: (ms: number, fn: () => void) => void; cancel: () => void } {
  const timer = useRef({ id: 0 });
  useEffect(() => {
    const t = timer.current;
    return () => window.clearTimeout(t.id);
  }, []);
  const cancel = useCallback(() => window.clearTimeout(timer.current.id), []);
  const after = useCallback((ms: number, fn: () => void) => {
    window.clearTimeout(timer.current.id);
    timer.current.id = window.setTimeout(fn, ms);
  }, []);
  return { after, cancel };
}

interface Anchors {
  trigger: RefObject<HTMLElement | null>;
  tip: RefObject<HTMLDivElement | null>;
}

/** Where the open tooltip sits (viewport px): placed before it paints, and again on any scroll or resize. */
function usePlacement(open: boolean, anchors: Anchors, placement: TipPlacement): { left: number; top: number } {
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const { trigger, tip } = anchors;
  useLayoutEffect(() => {
    if (!open) return;
    const place = (): void => {
      const t = trigger.current;
      const el = tip.current;
      if (!t || !el) return;
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      setPos(placeTip(t.getBoundingClientRect(), el.getBoundingClientRect(), viewport, placement));
    };
    place();
    // capture: a scroll inside any pane moves the trigger too
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, trigger, tip, placement]);
  return pos;
}

interface TooltipProps {
  id: string;
  entry: GlossaryEntry;
  /** The control's own words, first (see `TermTipOptions.heading`). */
  heading?: string;
  pos: { left: number; top: number };
  tipRef: RefObject<HTMLDivElement | null>;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}

function TermTooltip({ id, entry, heading, pos, tipRef, onPointerEnter, onPointerLeave }: TooltipProps): ReactElement {
  return createPortal(
    <div
      role="tooltip"
      id={id}
      ref={tipRef}
      className="term-tip"
      style={{ left: pos.left, top: pos.top }}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {heading && <span className="term-tip-heading">{heading}</span>}
      <span className="term-tip-term">{entry.term}</span>
      <span className="term-tip-short">{entry.short}</span>
      <span className="term-tip-long">{entry.long}</span>
    </div>,
    document.body,
  );
}

interface TriggerInputs {
  anchors: Anchors;
  tipId: string;
  shown: boolean;
  setOpen: (open: boolean) => void;
  delay: ReturnType<typeof useDelay>;
  /** The kind of pointer that pressed the trigger: its focus and click are that pointer's, not the keyboard's. */
  pointer: RefObject<string | null>;
  close: () => void;
}

/** The trigger's props: the mouse opens it after a rest and closes it on leaving, keyboard focus opens it at
 * once (a press focuses too, but that is the pointer's), and blur closes it. */
function useTrigger({ anchors, tipId, shown, setOpen, delay, pointer, close }: TriggerInputs): TipTriggerProps {
  const triggerRef = anchors.trigger;
  const ref = useCallback(
    (el: HTMLElement | null) => {
      triggerRef.current = el;
    },
    [triggerRef],
  );
  return {
    ref,
    "aria-describedby": shown ? tipId : undefined,
    onPointerDown: (e) => {
      pointer.current = e.pointerType;
    },
    onPointerEnter: (e) => {
      if (e.pointerType === "mouse") delay.after(TIP_OPEN_DELAY_MS, () => setOpen(true));
    },
    onPointerLeave: (e) => {
      if (e.pointerType === "mouse") delay.after(TIP_CLOSE_DELAY_MS, () => setOpen(false));
    },
    onFocus: () => {
      if (pointer.current !== null) return;
      delay.cancel();
      setOpen(true);
    },
    onBlur: () => {
      pointer.current = null;
      close();
    },
  };
}

export interface TermTipOptions {
  /** "side" suits a row in a list, where a tooltip below would cover the next rows. */
  placement?: TipPlacement;
  /** The control's own words (its label and key), shown first: a control with a glossary tip has no native
   * `title`, which would show beside the tip. */
  heading?: string;
}

/** The tooltip that explains glossary term `id` (nothing when `id` is undefined), and the props its trigger
 * takes. A control that takes them drops its native `title` (put that text in `heading`). */
export function useTermTip(id: TermId | undefined, { placement = "below", heading }: TermTipOptions = {}): TermTip {
  const words = useGlossary();
  const entry = id ? words[id] : null;
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const trigger = useRef<HTMLElement | null>(null);
  const tip = useRef<HTMLDivElement | null>(null);
  const anchors: Anchors = { trigger, tip };
  const pointer = useRef<string | null>(null);
  const delay = useDelay();
  const shown = open && entry !== null;
  const close = (): void => {
    delay.cancel();
    setOpen(false);
  };
  useEscapeLayer(close, shown);
  // a tap elsewhere closes it at once: a touch screen may not blur the trigger
  useOutsidePress([trigger, tip], close, { active: shown, event: "pointerdown" });
  const pos = usePlacement(shown, anchors, placement);
  const triggerProps = useTrigger({ anchors, tipId, shown, setOpen, delay, pointer, close });
  const onClick = (): void => {
    const by = pointer.current;
    pointer.current = null;
    delay.cancel();
    setOpen(by === "mouse" || !open);
  };
  const tooltip = shown ? (
    <TermTooltip
      id={tipId}
      entry={entry}
      heading={heading}
      pos={pos}
      tipRef={tip}
      onPointerEnter={delay.cancel}
      onPointerLeave={() => delay.after(TIP_CLOSE_DELAY_MS, () => setOpen(false))}
    />
  ) : null;
  return { entry, trigger: triggerProps, tooltip, onClick };
}
