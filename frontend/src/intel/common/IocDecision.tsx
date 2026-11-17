import { useState, type ReactElement } from "react";
import { Check, Eraser, X } from "lucide-react";
import { api } from "@shared/api";
import { IOC_LABEL } from "@shared/format";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { IocState } from "@shared/types";

type IocAction = "yes" | "no" | "unassessed";
/** The decisions that ask for a note first. */
type AskedAction = Exclude<IocAction, "unassessed">;

const DONE_TOAST: Readonly<Record<IocAction, string>> = {
  yes: "Confirmed as an IOC",
  no: "Rejected: not an IOC",
  unassessed: "IOC decision cleared",
};

const ASK: Readonly<
  Record<AskedAction, { title: string; submit: string; variant: "primary" | "danger"; explain: string }>
> = {
  yes: {
    title: "Confirm as an IOC",
    submit: "Confirm IOC",
    variant: "primary",
    explain: "Confirmed IOCs can be released in advisories and feed the red-infrastructure layer of the COP.",
  },
  no: {
    title: "Reject: not an IOC",
    submit: "Reject",
    variant: "danger",
    explain: "The team sees the decision on their board.",
  },
};

interface IocDecisionProps {
  obsId: string;
  state: IocState;
  note?: string;
  onDone: () => void;
  /** Icon-only buttons. */
  compact?: boolean;
}

/** Intel IOC decision on one observable: confirm, reject, or clear (POST /observables/{id}/ioc).
 * The note box starts from the current note; the note is sent only when it was changed, so an
 * emptied box clears the note and an untouched one keeps it (Clear keeps it too). */
export function IocDecision({ obsId, state, note, onDone, compact }: IocDecisionProps): ReactElement {
  const [asking, setAsking] = useState<AskedAction | null>(null);
  const [text, setText] = useState(note || "");
  const [busy, setBusy] = useState(false);
  const decide = async (action: IocAction, n: string | null) => {
    setBusy(true);
    try {
      const unchanged = n === null || n.trim() === (note || "").trim();
      await api.post(`/observables/${obsId}/ioc`, unchanged ? { action } : { action, note: n });
      toast(DONE_TOAST[action]);
      onDone();
      setAsking(null);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const ask = (action: AskedAction) => {
    setText(note || "");
    setAsking(action);
  };
  const label = (caption: string) => (compact ? undefined : caption);
  return (
    <span className="row ioc-decision" style={{ gap: 4 }}>
      {state !== "yes" && (
        <Button
          size="sm"
          variant={state === "candidate" ? "primary" : "default"}
          icon={<Check size={13} />}
          busy={busy && asking === "yes"}
          onClick={() => ask("yes")}
          title="Confirm as an IOC"
        >
          {label("Confirm")}
        </Button>
      )}
      {state !== "no" && (
        <Button size="sm" icon={<X size={13} />} onClick={() => ask("no")} title="Reject: not an IOC">
          {label("Reject")}
        </Button>
      )}
      {state !== "unassessed" && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Eraser size={13} />}
          onClick={() => decide("unassessed", null)}
          title="Clear the IOC decision"
          busy={busy && asking === null}
        >
          {label("Clear")}
        </Button>
      )}
      {asking && (
        <Modal
          title={ASK[asking].title}
          onClose={() => setAsking(null)}
          footer={
            <>
              <Button onClick={() => setAsking(null)}>Cancel</Button>
              <Button variant={ASK[asking].variant} busy={busy} onClick={() => decide(asking, text)}>
                {ASK[asking].submit}
              </Button>
            </>
          }
        >
          <p className="muted small">
            Currently: {IOC_LABEL[state] || state}. {ASK[asking].explain}
          </p>
          <Field label="Note (optional; travels with released indicators)">
            <AutoTextarea value={text} onChange={(e) => setText(e.target.value)} minRows={2} autoFocus />
          </Field>
        </Modal>
      )}
    </span>
  );
}
