import type { ReactElement } from "react";
import { ClampedText } from "./ClampedText";

/** A text this short fits in the lines a long one is cut to, whatever the column's width. */
const SHORT = { chars: 120, lines: 4 } as const;

function isShort(text: string): boolean {
  return text.length <= SHORT.chars && text.split("\n").length <= SHORT.lines;
}

export interface LongTextProps {
  text: string;
  /** Says how it looks, and with `clamped` how many lines of it show at first. */
  className: string;
  /** The id of what the text is about, which describes Show more where a page has several. */
  describedBy?: string;
}

/** A text that may be thousands of characters, cut to a few lines with Show more. A short one isn't measured, since a
 * page may hold hundreds of them. */
export function LongText({ text, className, describedBy }: LongTextProps): ReactElement {
  if (isShort(text)) return <p className={className}>{text}</p>;
  return <ClampedText text={text} className={className} describedBy={describedBy} />;
}
