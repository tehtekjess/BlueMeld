import type { ReactElement, ReactNode } from "react";
import { Button } from "../ui/Button";
import type { Submit } from "../ui/useSubmit";
import { formKeys, useTechWork } from "./techWork";

export interface CellFormProps {
  save: Submit<[]>;
  /** There is something to save. */
  ready: boolean;
  /** What its button says. */
  button?: string;
  children: ReactNode;
}

/** A small form open in a cell of an investigation plan's grid, with Save (Ctrl+Enter) and Cancel (Escape). */
export function CellForm({ save, ready, button = "Save", children }: CellFormProps): ReactElement {
  const { cancel } = useTechWork();
  return (
    <div className="plan-tech-form" onKeyDown={formKeys(() => void save.submit(), cancel)}>
      {children}
      <div className="plan-row-actions plan-left">
        <Button
          size="sm"
          variant="primary"
          busy={save.busy}
          disabled={!ready}
          title="Ctrl+Enter"
          onClick={() => void save.submit()}
        >
          {button}
        </Button>
        <Button size="sm" title="Esc" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
