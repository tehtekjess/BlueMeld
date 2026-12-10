import type { ReactElement } from "react";
import { useDecider } from "./bits";
import { footNote, type FormFoot } from "./suggestForm";

/** A form's line beside its buttons: where what it sends goes, and who approves it. */
export function FootNote({ form }: { form: FormFoot }): ReactElement {
  return <span className="plan-meta grow">{footNote(form, useDecider())}</span>;
}
