import { useId, type ReactElement } from "react";
import { AUTHORITY_VIA, authorityNamesSomeone, type AuthorityDraft } from "./authority";

interface AuthorityFieldsProps {
  value: AuthorityDraft;
  onChange: (next: AuthorityDraft) => void;
  /** The first choice's words: the approver's own authority ("My own authority"), or the instruction acted on. */
  delegatedLabel: string;
  /** The first choice is the approver's own, which needs no more said (Management); else it names who and how. */
  delegatedIsOwn: boolean;
  /** The action needs the customer's approval: only that choice is open. */
  customerOnly: boolean;
}

/** On whose authority an approval rests: a choice of two, and who gave it, how, a reference and when. */
export function AuthorityFields({
  value: d,
  onChange,
  delegatedLabel,
  delegatedIsOwn,
  customerOnly,
}: AuthorityFieldsProps): ReactElement {
  const id = useId();
  const set = (patch: Partial<AuthorityDraft>): void => onChange({ ...d, ...patch });
  const customer = d.kind === "customer";
  return (
    <fieldset className="authority-fields">
      <legend>On whose authority</legend>
      <label className="check">
        <input
          type="radio"
          name={`${id}-kind`}
          checked={!customer}
          disabled={customerOnly}
          onChange={() => set({ kind: "delegated" })}
        />{" "}
        {delegatedLabel}
      </label>
      <label className="check">
        <input type="radio" name={`${id}-kind`} checked={customer} onChange={() => set({ kind: "customer" })} /> The
        customer's approval
      </label>
      {customerOnly && <div className="muted small">This action needs the customer's approval.</div>}
      {authorityNamesSomeone(d, delegatedIsOwn) && (
        <div className="authority-grid">
          <div className="field">
            <label htmlFor={`${id}-by`}>{customer ? "Who at the customer approved it" : "Whose instruction"}</label>
            <input
              id={`${id}-by`}
              className="input"
              value={d.by}
              maxLength={200}
              placeholder={customer ? "Name and role" : "The incident commander"}
              onChange={(e) => set({ by: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-via`}>How it was given</label>
            <select id={`${id}-via`} className="select" value={d.via} onChange={(e) => set({ via: e.target.value })}>
              <option value="">Choose…</option>
              {Object.entries(AUTHORITY_VIA).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${id}-at`}>When (empty for now)</label>
            <input
              id={`${id}-at`}
              className="input"
              type="datetime-local"
              value={d.at}
              onChange={(e) => set({ at: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-ref`}>Reference (optional)</label>
            <input
              id={`${id}-ref`}
              className="input"
              value={d.ref}
              maxLength={200}
              placeholder="Ticket number, email subject"
              onChange={(e) => set({ ref: e.target.value })}
            />
          </div>
        </div>
      )}
    </fieldset>
  );
}
