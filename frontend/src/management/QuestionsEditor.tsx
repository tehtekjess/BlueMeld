import type { ReactElement } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { useFieldLabelId } from "@shared/ui/Field";

/** Editable list of questions for returns and requests for more information. Inside a Field, the field's label
 * names the list. */
export function QuestionsEditor({
  value,
  onChange,
}: {
  value: string[];
  onChange: (v: string[]) => void;
}): ReactElement {
  const labelId = useFieldLabelId();
  const items = value.length ? value : [""];
  return (
    <div className="mg-questions" role="group" aria-labelledby={labelId}>
      {items.map((q, i) => (
        <div key={i} className="row">
          <span className="mg-qnum">{i + 1}.</span>
          <input
            className="input"
            value={q}
            placeholder="A question for the team"
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                // read the list now: React clears e.currentTarget once the handler returns
                const list = e.currentTarget.closest(".mg-questions");
                onChange([...items.slice(0, i + 1), "", ...items.slice(i + 1)]);
                setTimeout(() => list?.querySelectorAll<HTMLInputElement>("input")[i + 1]?.focus());
              }
            }}
            aria-label={`Question ${i + 1}`}
          />
          <Button
            variant="ghost"
            size="sm"
            icon={<Trash2 size={14} />}
            aria-label="Remove question"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            disabled={items.length === 1 && !q}
          />
        </div>
      ))}
      <div>
        <Button size="sm" icon={<Plus size={14} />} onClick={() => onChange([...items, ""])}>
          Add question
        </Button>
      </div>
    </div>
  );
}
