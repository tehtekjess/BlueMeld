import { useRef, useState, type ReactElement, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { useClamped } from "./useClamp";

/** A text cut to three lines, with Show more only when the cut hides something, and Show less once it is open. With
 * `excerpt`, the folded view shows that part instead (the passage that matters), and Show more opens the whole. */
export function ClampedText({
  text,
  className,
  children,
  excerpt,
  describedBy,
}: {
  text: string;
  className: string;
  /** What to show in place of the bare text (the same words, marked up). */
  children?: ReactNode;
  /** What the folded view shows in place of the start of the text. */
  excerpt?: ReactNode;
  /** The id of what the text is about, which describes the button where a page has several. */
  describedBy?: string;
}): ReactElement {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [whole, setWhole] = useState(false);
  const hides = useClamped(ref, text, !whole);
  const folded = excerpt ?? children ?? text;
  return (
    <>
      <p ref={ref} className={cx(className, !whole && "clamped")}>
        {whole ? (children ?? text) : folded}
      </p>
      {(hides || whole || excerpt !== undefined) && (
        <Button
          size="sm"
          variant="ghost"
          className="plan-more"
          aria-expanded={whole}
          aria-describedby={describedBy}
          onClick={() => setWhole(!whole)}
        >
          {whole ? "Show less" : "Show more"}
        </Button>
      )}
    </>
  );
}
