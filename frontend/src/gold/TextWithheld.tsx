import type { ReactElement } from "react";

/** Under a card that is text evidence no task of the reader's cites: the server sent it without its
 * text, as Gold and executors see only the evidence their tasks cite (SPEC 1.3 note 3). */
export function TextWithheld(): ReactElement {
  return <p className="muted small">Evidence no task of yours cites; its text isn't shown here.</p>;
}
