// Apply or decline a Management suggestion on a TTP report, from its comment card.
import { useState, type ReactElement } from "react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { QueryFailure } from "@shared/ui/QueryFailure";
import type { QueryLike } from "@shared/ui/QueryState";
import { useSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import type { Card, TTPReportRow } from "@shared/types";
import { canEdit, useBoardCtx } from "../ctx";

/** Report states the team can still change: a suggestion applies only then. */
const EDITABLE_TTP: ReadonlySet<string> = new Set(["draft", "returned"]);

type Answer = "apply" | "decline";

function DeclineForm({
  note,
  setNote,
  busy,
  onSend,
  onCancel,
}: {
  note: string;
  setNote: (note: string) => void;
  busy: boolean;
  onSend: () => void;
  onCancel: () => void;
}): ReactElement {
  return (
    <div className="row" style={{ gap: 6 }}>
      <input
        className="input input-sm grow"
        autoFocus
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Why not (Management sees this)"
        onKeyDown={(e) => e.key === "Enter" && note.trim() && onSend()}
      />
      <Button size="sm" variant="primary" busy={busy} disabled={!note.trim()} onClick={onSend}>
        Decline
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function AnswerRow({
  ttp,
  known,
  busy,
  canApply,
  onApply,
  onDecline,
}: {
  ttp?: TTPReportRow;
  /** Whether the board's TTP reports have loaded, so a missing `ttp` really isn't listed. */
  known: boolean;
  busy: boolean;
  canApply: boolean;
  onApply: () => void;
  onDecline: () => void;
}): ReactElement {
  const b = useBoardCtx();
  const editable = ttp ? EDITABLE_TTP.has(ttp.status) : false;
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {canApply && (
        <Button
          size="sm"
          variant="primary"
          busy={busy}
          disabled={!editable}
          onClick={onApply}
          title={editable || !known ? undefined : "The report is under review"}
        >
          Apply
        </Button>
      )}
      <Button size="sm" onClick={onDecline}>
        Decline…
      </Button>
      {ttp && (
        <button type="button" className="linklike small" onClick={() => b.openTtp(ttp.id)}>
          Open {ttp.key}
        </button>
      )}
      {known && !editable && (
        <span className="muted small">
          Applying waits until {ttp?.key || "the report"} is returned to the team; you can decline now.
        </span>
      )}
    </div>
  );
}

export interface SuggestionActionsProps {
  card: Card;
  /** The report the suggestion is for, once the board's TTP reports have loaded. */
  ttp?: TTPReportRow;
  /** The board's TTP reports: until they load, Apply waits; if they fail, the reason shows with Try again. */
  ttpReports: QueryLike<TTPReportRow[]>;
}

/** Apply or decline a Management suggestion. Applying changes the TTP report, so it waits
 * until the report is back with the team. */
export function SuggestionActions({ card, ttp, ttpReports }: SuggestionActionsProps): ReactElement | null {
  const b = useBoardCtx();
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState("");
  // Apply, Decline and Enter share one answer in flight
  const { submit: send, busy } = useSubmit(async (action: Answer) => {
    await api.post(`/cards/${card.id}/suggestion`, { action, note: action === "decline" ? note : "" });
    toast(action === "apply" ? `Applied to ${ttp?.key || "the report"}` : "Declined; Management sees your reason");
    // busy until the card shows the answer: a second Apply would be refused (409)
    await b.changed();
  });
  if ((!b.perms.team && !b.perms.intel) || b.board.archived) return null;
  return (
    <div className="suggestion-actions" onClick={(e) => e.stopPropagation()}>
      {declining ? (
        <DeclineForm
          note={note}
          setNote={setNote}
          busy={busy}
          onSend={() => void send("decline")}
          onCancel={() => setDeclining(false)}
        />
      ) : (
        <AnswerRow
          ttp={ttp}
          known={ttpReports.data !== undefined}
          busy={busy}
          canApply={canEdit(b)}
          onApply={() => void send("apply")}
          onDecline={() => setDeclining(true)}
        />
      )}
      <QueryFailure query={ttpReports} errorTitle="Could not load the TTP reports" />
    </div>
  );
}
