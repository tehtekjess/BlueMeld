// The event form's two descriptions: the analyst's, and the plain-language one for Management.
import type { ReactElement } from "react";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Field } from "@shared/ui/Field";
import type { EventDraft } from "./eventDraft";

export interface EventDescriptionFieldsProps {
  /** The event being edited; the coach can draft the Management text for a saved event only. */
  eventId: string | undefined;
  analyst: string | undefined;
  management: string | null | undefined;
  onChange: (p: Pick<EventDraft, "description_analyst"> | Pick<EventDraft, "description_management">) => void;
  onRewrite?: (eventId: string) => void;
}

export function EventDescriptionFields({
  eventId,
  analyst,
  management,
  onChange,
  onRewrite,
}: EventDescriptionFieldsProps): ReactElement {
  return (
    <>
      <div className="span-2">
        <Field label="Analyst description">
          <AutoTextarea
            minRows={2}
            value={analyst || ""}
            onChange={(e) => onChange({ description_analyst: e.target.value })}
            placeholder="What the evidence shows, in your words"
          />
        </Field>
      </div>
      <div className="span-2">
        <Field
          label="Management description"
          action={
            eventId &&
            onRewrite && (
              <button type="button" className="linklike small" onClick={() => onRewrite(eventId)}>
                Draft it with the coach
              </button>
            )
          }
          hint="Plain language for the replay and Management. No indicator values."
        >
          <AutoTextarea
            minRows={2}
            value={management || ""}
            onChange={(e) => onChange({ description_management: e.target.value })}
          />
        </Field>
      </div>
    </>
  );
}
