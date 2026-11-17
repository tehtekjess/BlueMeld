// The board's dialogs: one at a time, picked by the page's dialog state.
import type { ReactElement } from "react";
import { api } from "@shared/api";
import { toast } from "@shared/toast";
import { Confirm } from "@shared/ui/Confirm";
import { useSubmit } from "@shared/ui/useSubmit";
import type { Card } from "@shared/types";
import { suggestsEvents } from "../ctx";
import { EventForm } from "../forms/EventForm";
import type { EventDraft } from "../forms/eventDraft";
import { Chooser } from "../modals/Chooser";
import { ActionForm } from "../modals/ActionForm";
import { AskGold } from "../modals/AskGold";
import { CheckDialog } from "../modals/CheckDialog";
import { CoachAsk } from "../modals/CoachAsk";
import { FindingsDialog } from "../modals/FindingsDialog";
import { Help } from "../modals/Help";
import { Resubmit } from "../modals/Resubmit";
import { SearchDialog } from "../modals/SearchDialog";
import { Suggestions } from "../modals/Suggestions";
import { HypothesisForm } from "../forms/HypothesisForm";
import { LinkForm } from "../forms/LinkForm";
import { AdjacentList } from "../adjacency/AdjacentList";
import { ConsolidateDialog } from "../adjacency/ConsolidateDialog";
import { NewTTPModal } from "../ttp/NewTTPModal";
import { ReplayOverlay } from "../common/ReplayOverlay";
import type { BoardHeader } from "@shared/types";
import type { ModalKind, ModalOf, ModalState } from "./modalState";

/** The start of a card's first line that names it in the chooser. */
const CHOOSER_LABEL_CHARS = 120;
/** The start of the evidence hash a tombstone confirmation shows. */
const HASH_PREVIEW_CHARS = 16;

/** What the dialogs need from the page. */
export interface DialogEnv {
  invId: string;
  wsId: string;
  b: BoardHeader;
  cards: readonly Card[];
  close: () => void;
  /** Refetch the board; settles once it has reloaded (see `BoardApi.changed`). */
  changed: () => Promise<void>;
  open: (m: ModalState) => void;
  suggestEvents: (cardId: string) => void;
  /** After "Report as TTP": clear the selection and open the new report. */
  onTtpCreated: (id: string) => void;
}

/** The event form; with the coach on, "Draft it with the coach" asks it for a management text and
 * closes the form once it has. A failure is a toast, and the form stays open with its edits. */
function EventDialog({ env, draft, coachOn }: { env: DialogEnv; draft: EventDraft; coachOn: boolean }): ReactElement {
  const rewrite = useSubmit(async (eventId: string) => {
    await api.post(`/investigations/${env.invId}/coach/rewrite`, { target: "event", event_id: eventId });
    toast("The coach is drafting it; the draft appears as a card");
    env.close();
  });
  return (
    <EventForm
      invId={env.invId}
      wsId={env.wsId}
      draft={draft}
      onClose={env.close}
      onSaved={env.changed}
      onRewrite={coachOn ? (eventId) => void rewrite.submit(eventId) : undefined}
    />
  );
}

/** "Suggest events from which card?": the cards with timestamps, newest first. */
function ChooseCardDialog({
  cards,
  onPick,
  onClose,
}: {
  cards: readonly Card[];
  onPick: (cardId: string) => void;
  onClose: () => void;
}): ReactElement {
  const options = cards
    .filter(suggestsEvents)
    .reverse()
    .map((x) => ({
      id: x.id,
      label: (x.body.split("\n")[0] ?? "").slice(0, CHOOSER_LABEL_CHARS) || x.evidence?.filename || x.id,
      sub: `${x.kind} · ${x.author_name || ""}`,
    }));
  return (
    <Chooser
      title="Suggest events from which card?"
      empty="No card has timestamps yet. Paste log lines into the composer first."
      options={options}
      onPick={onPick}
      onClose={onClose}
    />
  );
}

/** Tombstone a card's evidence. A failure stays in the dialog (Confirm shows it). */
function TombstoneDialog({ env, card }: { env: DialogEnv; card: Card }): ReactElement | null {
  const evidence = card.evidence;
  if (!evidence) return null;
  return (
    <Confirm
      title="Tombstone this evidence?"
      danger
      body={
        <>
          The file becomes unrecoverable through BlueMeld. Its SHA-256{" "}
          <span className="mono small">{evidence.sha256.slice(0, HASH_PREVIEW_CHARS)}…</span> and the audit trail
          remain. Legal hold blocks this.
        </>
      }
      requireText="Reason (recorded in the audit log)"
      confirmLabel="Tombstone"
      onConfirm={async (reason) => {
        await api.post(`/evidence/${evidence.id}/tombstone`, { reason });
        await env.changed();
      }}
      onClose={env.close}
    />
  );
}

function CloseBoardDialog({ env }: { env: DialogEnv }): ReactElement {
  return (
    <Confirm
      title="Close this board?"
      body="Work stops on it; its TTP reports and action requests carry on, and a lead can reopen it."
      optionalText="Why (optional, recorded on the board)"
      confirmLabel="Close"
      onConfirm={async (reason) => {
        await api.post(`/investigations/${env.invId}/close`, { reason });
        await env.changed();
      }}
      onClose={env.close}
    />
  );
}

function ReopenBoardDialog({ env }: { env: DialogEnv }): ReactElement {
  return (
    <Confirm
      title="Reopen this board?"
      body="The board opens for editing again."
      confirmLabel="Reopen"
      onConfirm={async () => {
        await api.post(`/investigations/${env.invId}/reopen`);
        await env.changed();
      }}
      onClose={env.close}
    />
  );
}

/** Place the board on legal hold (`on`), or lift its hold. A refusal stays in the dialog. */
function LegalHoldDialog({ env, on }: { env: DialogEnv; on: boolean }): ReactElement {
  return (
    <Confirm
      title={on ? "Place this board on legal hold?" : "Lift the legal hold?"}
      body={
        on
          ? "Retention keeps the board, and its evidence can't be tombstoned, until a lead or an admin lifts the hold. This is audited."
          : "Retention may then remove the board once it has been closed longer than the organization keeps boards, and its evidence can be tombstoned again. This is audited."
      }
      danger={!on}
      confirmLabel={on ? "Place on hold" : "Lift the hold"}
      onConfirm={async () => {
        await api.put(`/investigations/${env.invId}/legal-hold`, { legal_hold: on });
        await env.changed();
      }}
      onClose={env.close}
    />
  );
}

type Renderer<K extends ModalKind> = (m: ModalOf<K>, env: DialogEnv) => ReactElement | null;

/** Each dialog, by kind. */
const DIALOGS: { [K in ModalKind]: Renderer<K> } = {
  event: (m, env) => <EventDialog env={env} draft={m.draft} coachOn={env.b.coach.enabled && !env.b.coach.paused} />,
  hypothesis: (_m, env) => (
    <HypothesisForm invId={env.invId} current={env.b.hypothesis?.text} onClose={env.close} onSaved={env.changed} />
  ),
  coach: (_m, env) => <CoachAsk invId={env.invId} mode={env.b.coach.mode} onClose={env.close} />,
  gold: (m, env) => <AskGold invId={env.invId} cardId={m.cardId} onClose={env.close} onSaved={env.changed} />,
  action: (m, env) => (
    <ActionForm invId={env.invId} wsId={env.wsId} preset={m.preset} onClose={env.close} onSaved={env.changed} />
  ),
  resubmit: (m, env) => <Resubmit ar={m.ar} invId={env.invId} onClose={env.close} onSaved={env.changed} />,
  link: (_m, env) => <LinkForm invId={env.invId} wsId={env.wsId} onClose={env.close} onSaved={env.changed} />,
  suggest: (m, env) => (
    <Suggestions
      invId={env.invId}
      cardId={m.cardId}
      onClose={env.close}
      onSaved={env.changed}
      onEdit={(draft) => env.open({ t: "event", draft })}
    />
  ),
  chooseCard: (_m, env) => <ChooseCardDialog cards={env.cards} onPick={env.suggestEvents} onClose={env.close} />,
  replay: (m, env) => (
    <ReplayOverlay
      keyframes={m.kf}
      title={`#${env.b.investigation.number} ${env.b.investigation.title}`}
      subtitle="Draft replay of in-progress events"
      onClose={env.close}
    />
  ),
  adjacent: (_m, env) => <AdjacentList onClose={env.close} />,
  consolidate: (m, env) => <ConsolidateDialog other={m.other} onClose={env.close} />,
  newTtp: (m, env) => (
    <NewTTPModal eventIds={m.eventIds} cardIds={m.cardIds} onClose={env.close} onCreated={env.onTtpCreated} />
  ),
  tombstone: (m, env) => <TombstoneDialog env={env} card={m.card} />,
  close: (_m, env) => <CloseBoardDialog env={env} />,
  reopen: (_m, env) => <ReopenBoardDialog env={env} />,
  legalHold: (m, env) => <LegalHoldDialog env={env} on={m.on} />,
  help: (_m, env) => <Help onClose={env.close} />,
  findings: (_m, env) => <FindingsDialog invId={env.invId} onClose={env.close} onSaved={env.changed} />,
  check: (_m, env) => <CheckDialog invId={env.invId} onClose={env.close} onSaved={env.changed} />,
  search: (m, env) => <SearchDialog card={m.card} onClose={env.close} onSaved={env.changed} />,
};

function renderDialog<K extends ModalKind>(m: ModalOf<K>, env: DialogEnv): ReactElement | null {
  return DIALOGS[m.t](m, env);
}

/** The open dialog, if any. */
export function BoardModals({ modal, env }: { modal: ModalState | null; env: DialogEnv }): ReactElement | null {
  return modal ? renderDialog(modal, env) : null;
}
