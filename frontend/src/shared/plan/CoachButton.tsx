import { useState, type ReactElement } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "../ui/Button";
import { CoachPanel } from "./CoachPanel";
import type { PlanSource } from "./listData";

/** The plan heading's Coach button, beside Add or Suggest: it opens the coach's panel, where the reader asks it for a
 * review of the plan or a question about it (SPEC 5). Closing the panel gives the focus back to it. */
export function CoachButton({ source }: { source: PlanSource }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button icon={<Sparkles size={15} aria-hidden />} aria-expanded={open} onClick={() => setOpen(true)}>
        Coach
      </Button>
      {open && <CoachPanel source={source} onClose={() => setOpen(false)} />}
    </>
  );
}
