// Add or edit one subnet, service, trust, or baseline.
import { useMemo, useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Field, useFieldLabelId } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { toastError } from "@shared/toast";
import type { System } from "@shared/types";
import { DEFAULT_SPACE, FIELDS, saveBody, SINGULAR, SPACES, textOf, type FieldDef, type ListKind } from "./fields";
import type { EnvRow, EnvValues } from "./types";

export interface RowFormProps {
  wsId: string;
  kind: ListKind;
  /** The row to edit; null adds one. */
  row: EnvRow | null;
  /** The systems a "system" field picks from. */
  systems: System[];
  onClose: () => void;
  onSaved: () => void;
}

/** A new subnet is in blue space, the team's own network, until another space is picked. */
function initialValues(kind: ListKind, row: EnvRow | null): EnvValues {
  if (row) return { ...row };
  return kind === "subnets" ? { band: DEFAULT_SPACE } : {};
}

/** The form for one row of a list; Save sends every field of the list. */
export function RowForm({ wsId, kind, row, systems, onClose, onSaved }: RowFormProps): ReactElement {
  const [v, setV] = useState<EnvValues>(() => initialValues(kind, row));
  const [busy, setBusy] = useState(false);
  const sorted = useMemo(() => [...systems].sort((a, b) => a.label.localeCompare(b.label)), [systems]);
  const save = async () => {
    setBusy(true);
    try {
      const body = saveBody(FIELDS[kind], v);
      if (row) await api.patch(`/workspaces/${wsId}/environment/${kind}/${row.id}`, body);
      else await api.post(`/workspaces/${wsId}/environment/${kind}`, body);
      onSaved();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`${row ? "Edit" : "Add"} ${SINGULAR[kind]}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        {FIELDS[kind].map((f) => (
          <Field key={f.key} label={f.label}>
            <FieldInput f={f} v={v} systems={sorted} onChange={(value) => setV({ ...v, [f.key]: value })} />
          </Field>
        ))}
      </div>
    </Modal>
  );
}

/** One field's control, named by the field's label. */
function FieldInput({
  f,
  v,
  systems,
  onChange,
}: {
  f: FieldDef;
  v: EnvValues;
  systems: System[];
  onChange: (value: string | boolean | null) => void;
}): ReactElement {
  const labelledBy = useFieldLabelId();
  if (f.type === "band")
    return (
      <select
        className="select"
        value={textOf(v[f.key]) || DEFAULT_SPACE}
        onChange={(e) => onChange(e.target.value)}
        aria-labelledby={labelledBy}
      >
        {SPACES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
    );
  if (f.type === "system")
    return (
      <select
        className="select"
        value={textOf(v[f.key])}
        onChange={(e) => onChange(e.target.value || null)}
        aria-labelledby={labelledBy}
      >
        <option value="">—</option>
        {systems.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
            {s.role ? ` · ${s.role}` : ""}
          </option>
        ))}
      </select>
    );
  if (f.type === "textarea")
    return (
      <textarea
        className="textarea"
        value={textOf(v[f.key])}
        onChange={(e) => onChange(e.target.value)}
        aria-labelledby={labelledBy}
      />
    );
  return (
    <input
      className={`input${f.mono ? " mono" : ""}`}
      value={textOf(v[f.key])}
      onChange={(e) => onChange(e.target.value)}
      aria-labelledby={labelledBy}
    />
  );
}
