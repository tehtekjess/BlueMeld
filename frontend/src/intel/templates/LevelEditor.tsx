import { useMemo, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast, toastError } from "@shared/toast";
import { Confirm } from "@shared/ui/Confirm";
import { Empty } from "@shared/ui/Empty";
import { QueryState, type QueryLike } from "@shared/ui/QueryState";
import type { ResolvedTemplate } from "@shared/types";
import { ik } from "../keys";
import { AddFieldBar } from "./AddFieldBar";
import { deleteTemplate, saveTemplate, useResolvedTemplate } from "./data";
import { FieldCard } from "./FieldCard";
import { cleanField, mergeLevel, parentOf, templateProblems, type MergedField, type TemplateRow } from "./fields";
import { LevelHeader } from "./LevelHeader";
import { ResolvedModal } from "./ResolvedModal";
import { useLevelFields } from "./useLevelFields";

interface LevelEditorProps {
  /** null for the base template. */
  attackId: string | null;
  name: string;
  /** The stored level; undefined for a new override not saved yet. */
  row: TemplateRow | undefined;
  onDeleted: () => void;
}

/** Edit one template level: its fields as partial overrides of the inherited ones, with a live
 * preview of the resolved form. */
export function LevelEditor({ attackId, name, row, onDeleted }: LevelEditorProps): ReactElement {
  const qc = useQueryClient();
  const isBase = attackId === null;
  const parent = parentOf(attackId);
  const inheritedQ = useResolvedTemplate(parent, { enabled: !isBase });
  const resolvedQ = useResolvedTemplate(attackId);
  const lf = useLevelFields(row);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const [preview, setPreview] = useState(false);
  const inheritedFields = inheritedQ.data?.fields;
  const inherited = useMemo<MergedField[]>(() => (isBase ? [] : (inheritedFields ?? [])), [isBase, inheritedFields]);
  const inhByKey = useMemo(() => new Map(inherited.map((f) => [f.key, f])), [inherited]);
  const previewFields = useMemo(() => mergeLevel(inherited, lf.fields.map(cleanField)), [inherited, lf.fields]);
  const problems = templateProblems({
    fields: lf.fields,
    preview: previewFields,
    isBase,
    inheritedLoaded: isBase || !!inheritedQ.data,
  });

  const save = async () => {
    setBusy(true);
    try {
      const sent = lf.fields;
      const res = await saveTemplate(attackId, sent.map(cleanField));
      lf.markSaved(res.fields, sent);
      void qc.invalidateQueries({ queryKey: ik.templates });
      toast(`${isBase ? "Base template" : attackId} saved; new and returned reports use it`);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const notHere = inherited.filter((f) => !lf.fields.some((x) => x.key === f.key));
  return (
    <div className="col" style={{ gap: 12 }}>
      <LevelHeader
        attackId={attackId}
        name={name}
        parent={parent}
        row={row}
        resolved={resolvedQ.data}
        dirty={lf.dirty}
        problems={problems}
        busy={busy}
        onPreview={() => setPreview(true)}
        onDelete={() => setDel(true)}
        onDiscard={lf.discard}
        onSave={save}
      />

      <InheritedLoadError isBase={isBase} q={inheritedQ} />
      {!lf.fields.length && <NoFields isBase={isBase} />}
      {lf.fields.map((f, i) => (
        <FieldCard
          key={i}
          f={f}
          inherited={inhByKey.get(f.key)}
          isBase={isBase}
          open={lf.open.has(i)}
          onToggle={() => lf.toggle(i)}
          onChange={(nf) => lf.update(i, nf)}
          onRemove={() => lf.remove(i)}
          onUp={i > 0 ? () => lf.move(i, -1) : undefined}
          onDown={i < lf.fields.length - 1 ? () => lf.move(i, 1) : undefined}
        />
      ))}
      <AddFieldBar isBase={isBase} notHere={notHere} onAdd={lf.add} onRemoveInherited={lf.removeInherited} />

      {del && attackId !== null && (
        <DeleteOverride attackId={attackId} parent={parent} onClose={() => setDel(false)} onDeleted={onDeleted} />
      )}
      {preview && (
        <ResolvedModal
          title={isBase ? "Base template" : `${attackId} ${name}`}
          resolved={resolvedQ}
          local={lf.dirty ? previewFields : null}
          onClose={() => setPreview(false)}
        />
      )}
    </div>
  );
}

/** Why an override shows no inherited fields: its parent level failed to load. Nothing on the base. */
function InheritedLoadError({ isBase, q }: { isBase: boolean; q: QueryLike<ResolvedTemplate> }): ReactElement | null {
  if (isBase || !q.isError) return null;
  return <QueryState query={q} errorTitle="Could not load the inherited fields" />;
}

function NoFields({ isBase }: { isBase: boolean }): ReactElement {
  return (
    <div className="panel">
      <Empty title="No fields at this level">
        {isBase
          ? "Add the fields every report needs."
          : "This technique uses its parent's form unchanged. Override an inherited field or add a new one."}
      </Empty>
    </div>
  );
}

interface DeleteOverrideProps {
  attackId: string;
  parent: string | null | undefined;
  onClose: () => void;
  onDeleted: () => void;
}

/** Confirm deleting a technique override; a failure stays in the dialog. */
function DeleteOverride({ attackId, parent, onClose, onDeleted }: DeleteOverrideProps): ReactElement {
  const qc = useQueryClient();
  return (
    <Confirm
      title={`Delete the ${attackId} override?`}
      body={`${attackId} reports fall back to ${parent || "the base template"}. Reports already filed keep their values.`}
      danger
      confirmLabel="Delete override"
      onClose={onClose}
      onConfirm={async () => {
        await deleteTemplate(attackId);
        toast("Override deleted");
        void qc.invalidateQueries({ queryKey: ik.templates });
        onDeleted();
      }}
    />
  );
}
