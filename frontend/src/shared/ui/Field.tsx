import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useId,
  type ReactElement,
  type ReactNode,
} from "react";
import { CircleAlert } from "lucide-react";
import { AutoTextarea } from "./AutoTextarea";

/** The children a Field passes its control id to: the native controls, and AutoTextarea (a textarea). */
const TAKES_ID: ReadonlySet<unknown> = new Set(["input", "select", "textarea", AutoTextarea]);

const FieldLabelContext = createContext<string | undefined>(undefined);

/**
 * The id of the enclosing Field's label, when the Field could not tie the label to its child (a
 * component of its own, or a group such as `Seg`). Such a control sets it as its `aria-labelledby`.
 */
export function useFieldLabelId(): string | undefined {
  return useContext(FieldLabelContext);
}

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  /** The id of the control the label names, when the caller sets it. */
  htmlFor?: string;
  /** A control beside the label but outside it, such as a "Draft it with the coach" button. */
  action?: ReactNode;
  /** What is wrong with the value, as a sentence; shown under the hint, and the control is marked invalid and
   * described by it. */
  error?: ReactNode;
}

interface Tied {
  control: ReactNode;
  controlId?: string;
}

/** Tie the label to a lone native control (or AutoTextarea): use its id, or give it `id`; with `errorId`, mark it
 * invalid and described by the error. */
function tie(children: ReactNode, id: string, errorId?: string): Tied {
  if (!isValidElement<{ id?: unknown }>(children) || !TAKES_ID.has(children.type)) return { control: children };
  const own = children.props.id;
  const controlId = typeof own === "string" && own ? own : id;
  const invalid = errorId ? { "aria-invalid": true, "aria-describedby": errorId } : {};
  if (controlId === own && !errorId) return { control: children, controlId };
  return { control: cloneElement(children, { id: controlId, ...invalid }), controlId };
}

/**
 * A form field: its label, the control, and an optional hint below. The label names the control:
 * the one given by `htmlFor`, or a lone native control or AutoTextarea child (given an id if it has
 * none). Any other child can name itself from the label through `useFieldLabelId`. An `error` shows under
 * the hint, and marks a tied control invalid.
 */
export function Field({ label, hint, children, htmlFor, action, error }: FieldProps): ReactElement {
  const id = useId();
  const labelId = `${id}label`;
  const errorId = error ? `${id}error` : undefined;
  const tied = htmlFor ? { control: children, controlId: htmlFor } : tie(children, `${id}control`, errorId);
  const head = (
    <label id={labelId} htmlFor={tied.controlId}>
      {label}
    </label>
  );
  return (
    <div className="field">
      {action ? (
        <div className="field-head">
          {head}
          {action}
        </div>
      ) : (
        head
      )}
      <FieldLabelContext.Provider value={tied.controlId ? undefined : labelId}>
        {tied.control}
      </FieldLabelContext.Provider>
      {hint && <div className="hint">{hint}</div>}
      {error && (
        <div className="field-error" id={errorId}>
          <CircleAlert size={13} aria-hidden className="field-error-icon" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
