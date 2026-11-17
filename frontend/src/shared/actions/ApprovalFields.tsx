// Approving an action request, for Management and for the Intel lead's urgent sign-off: as requested or with a
// narrower scope, on whose authority, with a note for the executor (SPEC 2.9).
import { useId, useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { ActionRequest } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { AuthorityFields } from "./AuthorityFields";
import { authorityBody, authorityProblem, newAuthority, type AuthorityDraft } from "./authority";

/** The approval as typed. */
export interface ApprovalDraft {
  narrow: boolean;
  scope: string;
  note: string;
  authority: AuthorityDraft;
}

/** An approval being written: the draft, why it can't be sent yet, and sending it. */
export interface Approving {
  draft: ApprovalDraft;
  setDraft: (d: ApprovalDraft) => void;
  busy: boolean;
  /** Why the approval can't be sent yet, or null. */
  problem: string | null;
  submit: () => Promise<void>;
}

/** Approve `a`; `delegatedIsOwn` says the delegated authority is the approver's own (Management) rather than an
 * instruction it acts on (the Intel lead). `onDone` runs once the approval is recorded. */
export function useApproval(a: ActionRequest, delegatedIsOwn: boolean, onDone: () => void): Approving {
  const [draft, setDraft] = useState<ApprovalDraft>(() => ({
    narrow: false,
    scope: a.scope || "",
    note: "",
    authority: newAuthority(!!a.action_type?.needs_customer_approval),
  }));
  const [busy, setBusy] = useState(false);
  const problem =
    draft.narrow && !draft.scope.trim()
      ? "Write the narrower scope"
      : authorityProblem(draft.authority, delegatedIsOwn);
  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.post(`/action-requests/${a.id}/approve`, {
        approved_scope: draft.narrow ? draft.scope.trim() || null : null,
        note: draft.note,
        authority: authorityBody(draft.authority, delegatedIsOwn),
      });
      toast(`Approved; routed to ${a.executor_group}`);
      onDone();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return { draft, setDraft, busy, problem, submit };
}

interface ApprovalFieldsProps {
  a: ActionRequest;
  approving: Approving;
  /** The delegated choice's words: "My own authority", or the instruction acted on. */
  delegatedLabel: string;
  delegatedIsOwn: boolean;
}

/** The id of the line that says why an approval can't be sent yet; the confirm button points at it. */
export const approvalProblemId = (a: ActionRequest): string => `approval-problem-${a.id}`;

/** The scope (as requested or narrower), on whose authority, a note for the executor, and why the approval can't
 * be sent yet. */
export function ApprovalFields({ a, approving, delegatedLabel, delegatedIsOwn }: ApprovalFieldsProps): ReactElement {
  const { draft: d, setDraft } = approving;
  const set = (patch: Partial<ApprovalDraft>): void => setDraft({ ...d, ...patch });
  const name = useId();
  return (
    <>
      <fieldset className="authority-fields">
        <legend>Scope</legend>
        <label className="check">
          <input type="radio" name={name} checked={!d.narrow} onChange={() => set({ narrow: false })} /> Approve as
          requested
        </label>
        <div className="muted small" style={{ marginLeft: 22 }}>
          {a.scope || "No scope given"}
        </div>
        <label className="check">
          <input type="radio" name={name} checked={d.narrow} onChange={() => set({ narrow: true })} /> Approve with a
          narrower scope
        </label>
        {d.narrow && (
          <AutoTextarea
            minRows={2}
            value={d.scope}
            onChange={(e) => set({ scope: e.target.value })}
            aria-label="Approved scope"
          />
        )}
      </fieldset>
      <AuthorityFields
        value={d.authority}
        onChange={(authority) => set({ authority })}
        delegatedLabel={delegatedLabel}
        delegatedIsOwn={delegatedIsOwn}
        customerOnly={!!a.action_type?.needs_customer_approval}
      />
      <div className="field">
        <label htmlFor={`note-${a.id}`}>Note for the executor (optional)</label>
        <AutoTextarea id={`note-${a.id}`} minRows={2} value={d.note} onChange={(e) => set({ note: e.target.value })} />
      </div>
      {approving.problem && (
        <p id={approvalProblemId(a)} className="small muted" role="status">
          {approving.problem}
        </p>
      )}
    </>
  );
}
