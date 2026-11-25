import { useRef, useState, type ReactElement, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { useClamped } from "./useClamp";

/** A text cut to three lines, with Show more only when the cut hides something, and Show less once it is open. */
export function ClampedText({
  text,
  className,
  children,
}: {
  text: string;
  className: string;
  /** What to show in place of the bare text (the same words, marked up). */
  children?: ReactNode;
}): ReactElement {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [whole, setWhole] = useState(false);
  const hides = useClamped(ref, text, !whole);
  return (
    <>
      <p ref={ref} className={cx(className, !whole && "clamped")}>
        {children ?? text}
      </p>
      {(hides || whole) && (
        <Button size="sm" variant="ghost" className="plan-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : "Show more"}
        </Button>
      )}
    </>
  );
}
