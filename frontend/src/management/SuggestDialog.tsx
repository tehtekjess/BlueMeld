// Management's structured suggestion to a team: add a detail (observable) from the investigation
// to a report, or remove one from it. The team applies or declines it on their board.
import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { api, ApiError, HTTP_STATUS } from "@shared/api";
import { obsLabel } from "@shared/observables/labels";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { QueryState } from "@shared/ui/QueryState";
import { Seg } from "@shared/ui/Seg";
import { isNotFound, mk } from "./data";
import { useSuggestForm, type SuggestForm, type SuggestType } from "./useSuggestForm";

/** Above this many details, a filter box narrows the list. */
const FILTER_ABOVE_CHOICES = 10;
/** Height of the detail list, in rows. */
const LIST_ROWS = { min: 3, max: 8 };
/** The chosen report's load error. */
const REPORT_ERROR_TITLE = "Could not load this report";

interface SuggestDialogProps {
  invId: string;
  versionId?: string;
  observableId?: string;
  type?: SuggestType;
  onClose: () => void;
}

/** Suggest adding a detail from the investigation to a report, or removing one from it. */
export function SuggestDialog({
  invId,
  versionId,
  observableId,
  type: initialType,
  onClose,
}: SuggestDialogProps): ReactElement {
  const qc = useQueryClient();
  const form = useSuggestForm({ invId, versionId, observableId, initialType });
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    if (!form.valid) return;
    setBusy(true);
    try {
      await api.post(`/management/investigations/${invId}/comments`, form.request());
      toast("Suggestion sent; the team applies or declines it");
      void qc.invalidateQueries({ queryKey: mk.inv(invId) });
      void qc.invalidateQueries({ queryKey: ["mgmt", "version"] });
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Suggest a change to a report"
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<Link2 size={15} />} busy={busy} disabled={!form.valid} onClick={submit}>
            Send suggestion
          </Button>
        </>
      }
    >
      <SuggestBody form={form} />
    </Modal>
  );
}

/** The server refused the investigation (not found, or not visible to Management), rather than failing to
 * load it. */
function isRefused(error: unknown): boolean {
  return isNotFound(error) || (error instanceof ApiError && error.status === HTTP_STATUS.forbidden);
}

function SuggestBody({ form }: { form: SuggestForm }): ReactElement {
  if (isRefused(form.live.error))
    return <div className="callout callout-warn small">This investigation is not available to you.</div>;
  if (!form.live.data) return <QueryState query={form.live} errorTitle="Could not load this investigation" />;
  if (!form.versionOptions.length)
    return (
      <div className="callout small">
        No report from this investigation has reached you yet, so there is nothing to suggest a change to.
      </div>
    );
  return (
    <>
      <p className="muted small">
        The team sees your suggestion on their board and can apply it in one click while the report is with them, or
        decline it with a reason.
      </p>
      <Field label="Report" htmlFor="sg-report">
        <select
          id="sg-report"
          className="select"
          value={form.verId}
          onChange={(e) => form.chooseReport(e.target.value)}
        >
          {form.versionOptions.map((r) => (
            <option key={r.version_id} value={r.version_id}>
              {r.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="field">
        <label>Suggestion</label>
        <Seg<SuggestType>
          value={form.type}
          onChange={form.chooseType}
          options={[
            { value: "tie_observable", label: "Add a detail to the report" },
            { value: "untie_observable", label: "Remove a detail from the report" },
          ]}
        />
      </div>
      <ObservablePicker form={form} />
      {form.type === "tie_observable" && <FieldPicker form={form} />}
      <Field label="Why (optional)" htmlFor="sg-body">
        <AutoTextarea
          id="sg-body"
          minRows={2}
          value={form.body}
          onChange={(e) => form.setBody(e.target.value)}
          placeholder="A sentence on why this matters"
        />
      </Field>
    </>
  );
}

/** The detail to add or remove, with a filter box when the list is long. */
function ObservablePicker({ form }: { form: SuggestForm }): ReactElement {
  const adding = form.type === "tie_observable";
  return (
    <div className="field">
      <label htmlFor="sg-obs">{adding ? "Detail from the investigation" : "Detail on the report"}</label>
      {form.choices.length > FILTER_ABOVE_CHOICES || form.filter ? (
        <input
          className="input"
          placeholder="Filter"
          value={form.filter}
          onChange={(e) => form.setFilter(e.target.value)}
          aria-label="Filter details"
        />
      ) : null}
      <ObservableList form={form} />
    </div>
  );
}

function ObservableList({ form }: { form: SuggestForm }): ReactElement {
  const adding = form.type === "tie_observable";
  if (!adding && !form.version.data) return <QueryState query={form.version} errorTitle={REPORT_ERROR_TITLE} />;
  if (form.choices.length === 0)
    return <div className="muted small">{adding ? "No details match." : "This report lists no details."}</div>;
  return (
    <select
      id="sg-obs"
      className="select mg-obs-select"
      size={Math.min(LIST_ROWS.max, Math.max(LIST_ROWS.min, form.choices.length))}
      value={form.obs}
      onChange={(e) => form.setObs(e.target.value)}
    >
      {form.choices.map((o) => (
        <option key={o.id} value={o.id}>
          {obsLabel(o.type, o.subtype)}: {o.value}
          {adding && form.onReport.has(o.id) ? " (already on the report)" : ""}
        </option>
      ))}
    </select>
  );
}

/** Where on the report the added detail belongs. If the report fails to load, its load error with Try again
 * stands in place of the places; it also explains the missing "already on the report" marks above it. */
function FieldPicker({ form }: { form: SuggestForm }): ReactElement {
  if (form.version.isError && !form.version.data)
    return (
      <Field label="Where it belongs (optional)">
        <QueryState query={form.version} errorTitle={REPORT_ERROR_TITLE} />
      </Field>
    );
  return (
    <Field
      label="Where it belongs (optional)"
      htmlFor="sg-field"
      hint="Leave as supporting detail if unsure; the team can place it."
    >
      <select id="sg-field" className="select" value={form.field} onChange={(e) => form.setField(e.target.value)}>
        <option value="">Supporting detail</option>
        {form.fields.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
      </select>
    </Field>
  );
}
