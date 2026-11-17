// The TTP report's words: its title, the behavior, and the draft for Management (which the coach
// can write).
import type { ReactElement } from "react";
import { Wand2 } from "lucide-react";
import { api } from "@shared/api";
import { Field } from "@shared/ui/Field";
import { useSubmit } from "@shared/ui/useSubmit";
import type { TTPReport } from "@shared/types";
import { AutoText } from "../common/AutoText";
import { useBoardCtx } from "../ctx";
import type { FormCalls } from "./formCalls";

interface SectionProps {
  t: TTPReport;
  calls: FormCalls;
}

/** "Draft it with the coach" for the draft for management, when the coach is on; beside the field's
 * label, not in it, so it neither takes the label's name nor its clicks. It asks once per click. */
function CoachDraftButton({ t, calls }: SectionProps): ReactElement | null {
  const b = useBoardCtx();
  const ask = useSubmit(() =>
    calls.call(
      () =>
        api.post(`/investigations/${b.invId}/coach/rewrite`, {
          target: "ttp_management_text",
          ttp_report_id: t.id,
        }),
      "The coach is drafting it; the draft appears as a card",
    ),
  );
  if (!b.board.coach.enabled || b.board.coach.paused) return null;
  return (
    <button type="button" className="linklike small" disabled={ask.busy} onClick={() => void ask.submit()}>
      <Wand2 size={11} /> Draft it with the coach
    </button>
  );
}

/** The report's title and what happened. */
function TitleAndBehavior({ t, calls }: SectionProps): ReactElement {
  return (
    <>
      <div id="ttp-core-title">
        <Field label="Title">
          <AutoText
            single
            value={t.title}
            onSave={(v) => calls.patch({ title: v })}
            onSaving={calls.track}
            placeholder="Short name for this occurrence"
          />
        </Field>
      </div>
      <div id="ttp-core-behavior">
        <Field label="Behavior" hint="What happened, on which systems, and how the evidence shows it.">
          <AutoText
            value={t.behavior}
            onSave={(v) => calls.patch({ behavior: v })}
            onSaving={calls.track}
            rows={3}
            placeholder="Scheduled task UpdateCheck created on WKS-HR-02, running upd.exe as h.ali…"
          />
        </Field>
      </div>
    </>
  );
}

/** Which of the section's fields show: all of them (the full form), or one step's: the title and the
 * behavior ("story"), or the draft for management. */
export type NarrativePart = "all" | "story" | "management";

export interface NarrativeSectionProps extends SectionProps {
  part?: NarrativePart;
}

export function NarrativeSection({ t, calls, part = "all" }: NarrativeSectionProps): ReactElement {
  const b = useBoardCtx();
  return (
    <section className="tf-sec">
      {part !== "management" && <TitleAndBehavior t={t} calls={calls} />}
      {part !== "story" && (
        <Field
          label={`Draft for ${b.labels.management || "management"}`}
          action={<CoachDraftButton t={t} calls={calls} />}
          hint={`Plain language, no indicator values. The ${b.labels.intel_cell || "Intel cell"} lead finalizes it.`}
        >
          <AutoText
            value={t.management_text}
            onSave={(v) => calls.patch({ management_text: v })}
            onSaving={calls.track}
            rows={2}
          />
        </Field>
      )}
    </section>
  );
}
