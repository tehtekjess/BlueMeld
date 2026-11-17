// The event form's principal: the account or process that acted.
import { useState, type ReactElement } from "react";
import { X } from "lucide-react";
import { Field } from "@shared/ui/Field";
import { TypedChip } from "@shared/observables/TypedChip";
import type { ObservableValue } from "./endpoints";
import { ObservablePicker } from "./ObservablePicker";

const PRINCIPAL_TYPES = ["user", "process"];

export interface PrincipalFieldProps {
  invId: string;
  principal: ObservableValue | undefined;
  onChange: (principal: ObservableValue) => void;
}

/** The principal as a chip (its type can be changed), or a type and a picker to choose one. */
export function PrincipalField({ invId, principal, onChange }: PrincipalFieldProps): ReactElement {
  const [principalType, setPrincipalType] = useState<string>(principal?.type === "process" ? "process" : "user");
  return (
    <Field label="Principal (optional)" hint="The account or process that acted.">
      {principal ? (
        <div className="picked">
          <TypedChip
            o={principal}
            types={PRINCIPAL_TYPES}
            onRetype={(t) => {
              setPrincipalType(t.type);
              onChange(t);
            }}
          />
          <button type="button" className="icon-x" onClick={() => onChange(null)} aria-label="Clear the principal">
            <X size={12} />
          </button>
        </div>
      ) : (
        <div className="row" style={{ gap: 6, alignItems: "flex-start" }}>
          <select
            className="select"
            style={{ width: 104 }}
            value={principalType}
            onChange={(e) => setPrincipalType(e.target.value)}
            aria-label="Principal type"
          >
            <option value="user">User</option>
            <option value="process">Process</option>
          </select>
          <div className="grow">
            <ObservablePicker
              key={principalType}
              invId={invId}
              types={[principalType]}
              onPick={onChange}
              placeholder={principalType === "user" ? "CORP\\j.moreno" : "powershell.exe"}
            />
          </div>
        </div>
      )}
    </Field>
  );
}
