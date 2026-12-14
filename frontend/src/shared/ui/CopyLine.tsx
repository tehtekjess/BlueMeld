import type { ReactElement } from "react";
import { CopyButton } from "./CopyButton";

interface CopyLineProps {
  /** The text to copy: a command, a key, an identifier. */
  text: string;
  /** The copy button's accessible name; "Copy" by default. */
  label?: string;
}

/** A line of text to copy whole (a command to run, a secret shown once), in a box with a copy button. */
export function CopyLine({ text, label }: CopyLineProps): ReactElement {
  return (
    <div className="copy-line">
      <code>{text}</code>
      <CopyButton text={text} label={label} />
    </div>
  );
}
