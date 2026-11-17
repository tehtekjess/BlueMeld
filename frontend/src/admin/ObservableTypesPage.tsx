import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Save, Trash2 } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { registerCustomTypes } from "@shared/observables/labels";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { useExclusiveSubmit, useSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import { keys, useObservableTypes, type CustomType } from "./data";
import { PageHead } from "./common/PageHead";

/** A shorter name is refused: it would not describe a type. */
const MIN_TYPE_NAME_LENGTH = 2;

/** The custom observable types people added from the tag menu: add, rename, and delete unused ones. */
export function ObservableTypesPage(): ReactElement {
  const qc = useQueryClient();
  const labels = useLabels();
  const { data, isLoading, error, refetch } = useObservableTypes();
  const [names, setNames] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState("");

  /** Run a change, reload the types for every open tag menu, and toast `done`. A failure rejects; the
   * button that started it toasts it and stays busy until it ends (the add form and each row have their
   * own guard). */
  const act = async <T,>(fn: () => Promise<T>, done: string | ((r: T) => string)): Promise<void> => {
    const r = await fn();
    // refetch even when the cached list counts as fresh, then register it as /me's list is at load
    await qc.invalidateQueries({ queryKey: keys.observableTypes }, { throwOnError: true });
    const fresh = qc.getQueryData<CustomType[]>(keys.observableTypes);
    if (fresh) registerCustomTypes(fresh.map(({ key, label }) => ({ key, label })));
    toast(typeof done === "function" ? done(r) : done);
  };
  if (error && !data)
    return <LoadError error={error} onRetry={() => refetch()} title="Could not load the observable types" />;
  if (isLoading || !data) return <Loading />;

  const add = async (): Promise<void> => {
    const sent = adding;
    // naming an existing type returns it (created: false) instead of adding another
    await act(
      () => api.post<CustomType & { created?: boolean }>("/observable-types", { label: sent.trim() }),
      (t) => (t.created === false ? `${t.label} already exists` : `Added ${t.label}`),
    );
    // a name typed while the add was in flight stays in the box
    setAdding((current) => (current === sent ? "" : current));
  };
  const rename = async (t: CustomType, name: string): Promise<void> => {
    await act(() => api.patch(`/observable-types/${t.key}`, { label: name.trim() }), `Renamed to ${name.trim()}`);
    // a name typed again while the rename was in flight stays, to rename again
    setNames((prev) => (prev[t.key] === name ? withoutKey(prev, t.key) : prev));
  };

  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <PageHead
        title="Observable types"
        sub={`Types people added from the tag menu when no built-in type fit. Every team and the ${labels.intel_cell || "Intel cell"} share them. Renaming keeps the observables; a type can be deleted once nothing on a board uses it.`}
      />
      <AddTypeForm value={adding} onChange={setAdding} onAdd={add} />
      <section className="panel">
        {data.length === 0 ? (
          <div className="panel-pad small muted">
            No custom types yet. People add them from the tag menu: Other…, then type a name.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Key</th>
                  <th>On boards</th>
                  <th>Added</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.map((t) => (
                  <TypeRow
                    key={t.key}
                    type={t}
                    name={names[t.key] ?? t.label}
                    onName={(name) => setNames({ ...names, [t.key]: name })}
                    onRename={(name) => rename(t, name)}
                    onDelete={() => act(() => api.del(`/observable-types/${t.key}`), `Deleted ${t.label}`)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

interface TypeRowProps {
  type: CustomType;
  /** The name as typed; a rename button shows while it differs from the saved label. */
  name: string;
  onName: (name: string) => void;
  /** Rename or delete; each rejects on failure. */
  onRename: (name: string) => Promise<void>;
  onDelete: () => Promise<void>;
}

/** A type's row. Its rename and delete run one at a time: a second click while one is in flight sends
 * nothing. */
function TypeRow({ type: t, name, onName, onRename, onDelete }: TypeRowProps): ReactElement {
  const { running, run } = useExclusiveSubmit<"rename" | "delete">();
  const changed = name.trim() !== t.label;
  return (
    <tr>
      <td className="cell-input">
        <div className="row" style={{ gap: 6 }}>
          <input
            className="input"
            style={{ minWidth: 220 }}
            value={name}
            onChange={(e) => onName(e.target.value)}
            aria-label={`Name of ${t.label}`}
          />
          {changed && (
            <Button
              size="sm"
              variant="primary"
              icon={<Save size={14} />}
              busy={running === "rename"}
              disabled={running !== null}
              onClick={() => run("rename", () => onRename(name))}
            >
              Rename
            </Button>
          )}
        </div>
      </td>
      <td className="mono small">{t.key}</td>
      <td>{t.uses}</td>
      <td className="small muted">{new Date(t.created_at).toLocaleDateString()}</td>
      <td>
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 size={14} />}
          busy={running === "delete"}
          disabled={t.uses > 0 || running !== null}
          title={t.uses > 0 ? "Retype or remove the observables that use it first" : "Delete this type"}
          onClick={() => run("delete", onDelete)}
          aria-label={`Delete ${t.label}`}
        />
      </td>
    </tr>
  );
}

/** A copy of `record` without `key`. */
function withoutKey(record: Record<string, string>, key: string): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

interface AddTypeFormProps {
  value: string;
  onChange: (value: string) => void;
  /** Add the type named; rejects on failure. */
  onAdd: () => Promise<void>;
}

/** The new type's name and Add type, which sends it once: a second click while it is in flight sends nothing. */
function AddTypeForm({ value, onChange, onAdd }: AddTypeFormProps): ReactElement {
  const ready = value.trim().length >= MIN_TYPE_NAME_LENGTH;
  const { submit, busy } = useSubmit(onAdd, { ready });
  return (
    <div className="row" style={{ gap: 8, marginBottom: 12 }}>
      <input
        className="input"
        style={{ maxWidth: 320 }}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Name a type, e.g. Named pipe"
        aria-label="New type name"
      />
      <Button icon={<Plus size={15} />} busy={busy} disabled={!ready} onClick={() => void submit()}>
        Add type
      </Button>
    </div>
  );
}
