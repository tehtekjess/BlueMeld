import type { ReactElement } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { useFieldLabelId } from "@shared/ui/Field";

interface QuestionsEditorProps {
  value: string[];
  onChange: (v: string[]) => void;
}

/** Editable list of questions for returns. Inside a Field, the field's label names the list. */
export function QuestionsEditor({ value, onChange }: QuestionsEditorProps): ReactElement {
  const labelId = useFieldLabelId();
  return (
    <div className="col" style={{ gap: 6 }} role="group" aria-labelledby={labelId}>
      {value.map((q, i) => (
        <div key={i} className="row" style={{ alignItems: "flex-start" }}>
          <span className="muted small" style={{ paddingTop: 7, width: 18 }}>
            {i + 1}.
          </span>
          <textarea
            className="textarea"
            style={{ minHeight: 38 }}
            rows={1}
            value={q}
            placeholder="Ask for the evidence you need…"
            onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))}
          />
          <Button
            variant="ghost"
            size="sm"
            icon={<Trash2 size={14} />}
            aria-label="Remove question"
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          />
        </div>
      ))}
      <div>
        <Button size="sm" icon={<Plus size={14} />} onClick={() => onChange([...value, ""])}>
          Add question
        </Button>
      </div>
    </div>
  );
}
