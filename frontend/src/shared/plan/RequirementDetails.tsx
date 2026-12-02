// One requirement in full on a team's plan (SPEC 8): why it matters, the team's answer and the incident's, and what
// the reader may do with it. A suggestion shows who suggested it, with Approve and Decline or Withdraw.
import { useId, useState, type ReactElement, type ReactNode } from "react";
import { useLabels, useMe } from "../auth";
import { ago } from "../format";
import { AnswerDialog } from "../requirements/AnswerDialog";
import type { RequirementChanges } from "../requirements/data";
import { DecideButtons, WithdrawButton } from "../requirements/SuggestionsPanel";
import { confidenceLabel } from "../requirements/words";
import type { PlanRequirement, PlanRequirements, RequirementAnswer, SuggestedRequirement } from "../types";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";

/** The team whose plan it is. */
export interface PlanTeam {
  id: string;
  name: string;
}

/** The requirement open in the dialog: one on the list (with its place), or a suggestion. */
export type Opened =
  { kind: "requirement"; r: PlanRequirement; n: number } | { kind: "suggestion"; s: SuggestedRequirement };

interface RequirementDetailsProps {
  opened: Opened;
  d: PlanRequirements;
  team: PlanTeam;
  changes: RequirementChanges;
  onClose: () => void;
}

/** A requirement's details, or a suggestion's; the answer dialog takes its place while an answer is written. */
export function RequirementDetails({ opened, d, team, changes, onClose }: RequirementDetailsProps): ReactElement {
  const [answering, setAnswering] = useState(false);
  if (opened.kind === "suggestion")
    return <SuggestionDetails s={opened.s} adds={d.adds} changes={changes} onClose={onClose} />;
  const { r, n } = opened;
  if (answering)
    return (
      <AnswerDialog
        requirement={r}
        team={team}
        current={(teamId) => (teamId ? r.team_answer : r.answer)}
        onSave={(a) => changes.answer(r.id, a)}
        onClose={onClose}
      />
    );
  return (
    <Modal
      title={`Requirement ${n}`}
      onClose={onClose}
      footer={
        <>
          <span className="grow" />
          {d.answers && (
            <Button variant="primary" onClick={() => setAnswering(true)}>
              {r.team_answer ? `Change the answer for ${team.name}` : `Answer for ${team.name}`}
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="plan-details">
        <p className="plan-details-text">{r.text}</p>
        <Why why={r.why} />
        <Part title={`The answer for ${team.name}`}>
          <AnswerText a={r.team_answer} none={`Not answered for ${team.name} yet.`} />
        </Part>
        <Part title="The incident's answer">
          <AnswerText a={r.answer} none="Not answered yet." />
        </Part>
      </div>
    </Modal>
  );
}

interface SuggestionDetailsProps {
  s: SuggestedRequirement;
  adds: boolean;
  changes: RequirementChanges;
  onClose: () => void;
}

/** A suggestion: what it asks and why, who suggested it, and who decides; Approve and Decline for Management,
 * Withdraw for whoever suggested it. A decision closes the dialog. */
function SuggestionDetails({ s, adds, changes, onClose }: SuggestionDetailsProps): ReactElement {
  const labels = useLabels();
  const mine = s.by.id === useMe().user.id;
  const textId = useId();
  // the dialog closes once the decision is saved; a refusal keeps it open, with its reason in a toast
  const closing: RequirementChanges = {
    ...changes,
    approve: async (id) => onClosed(await changes.approve(id), onClose),
    decline: async (id) => onClosed(await changes.decline(id), onClose),
    withdraw: async (id) => onClosed(await changes.withdraw(id), onClose),
  };
  return (
    <Modal
      title="Suggested requirement"
      onClose={onClose}
      footer={
        <>
          <span className="grow" />
          {adds && <DecideButtons id={s.id} changes={closing} describedBy={textId} />}
          {mine && !adds && <WithdrawButton id={s.id} changes={closing} describedBy={textId} />}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="plan-details">
        <p className="plan-details-text" id={textId}>
          {s.text}
        </p>
        <p className="plan-meta">
          Suggested by {mine ? "you" : (s.by.name ?? "someone")}, {ago(s.at)}. It joins the list once{" "}
          {labels.management} approves it.
        </p>
        <Why why={s.why} />
      </div>
    </Modal>
  );
}

function onClosed<T>(value: T, close: () => void): T {
  close();
  return value;
}

function Why({ why }: { why: string }): ReactElement {
  return <Part title="Why it matters">{why ? <p>{why}</p> : <p className="plan-none">Not given.</p>}</Part>;
}

function Part({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="plan-details-part">
      <h3 className="plan-sub">{title}</h3>
      <div>{children}</div>
    </section>
  );
}

/** An answer, how sure and who gave it when; or that there is none yet. */
function AnswerText({ a, none }: { a: RequirementAnswer | null; none: string }): ReactElement {
  if (!a) return <p className="plan-none">{none}</p>;
  return (
    <>
      <p className="plan-details-answer">{a.text}</p>
      <p className="plan-meta">
        {a.confidence ? `${confidenceLabel(a.confidence)} · ` : ""}
        {a.by.name ?? "Someone"}, {ago(a.at)}
      </p>
    </>
  );
}
