// One requirement in full on a team's plan (SPEC 8): why it matters, the team's answer and the incident's, and what
// the reader may do with it. A suggestion shows who suggested it, with Approve and Decline or Withdraw.
import { useEffect, useId, useState, type ReactElement, type ReactNode } from "react";
import { useLabels, useMe } from "../auth";
import { ago } from "../format";
import { AnswerDialog } from "../requirements/AnswerDialog";
import type { RequirementChanges } from "../requirements/data";
import { DecideButtons, WithdrawButton } from "../requirements/SuggestionsPanel";
import { confidenceLabel } from "../requirements/words";
import type { PlanRequirement, PlanRequirements, RequirementAnswer, SuggestedRequirement } from "../types";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import type { PlanSource, PlanTeam } from "./listData";
import { fullFor } from "./PlanSuggestions";
import { standingHere, standingWhose } from "./standing";
import { SupportDialog, SupportingHypotheses } from "./SupportingHypotheses";

/** The requirement open in the dialog, by id: one on the list, or a suggestion. */
export interface Opened {
  kind: "requirement" | "suggestion";
  id: string;
}

/** The opened one as the latest data has it: a requirement with its place, a suggestion, or none once it is gone. */
type Shown = { kind: "requirement"; r: PlanRequirement; n: number } | { kind: "suggestion"; s: SuggestedRequirement };

function shownOf(opened: Opened, d: PlanRequirements): Shown | null {
  if (opened.kind === "suggestion") {
    const s = d.suggestions.find((x) => x.id === opened.id);
    return s ? { kind: "suggestion", s } : null;
  }
  const r = d.requirements.find((x) => x.id === opened.id);
  return r ? { kind: "requirement", r, n: d.requirements.indexOf(r) + 1 } : null;
}

interface RequirementDetailsProps {
  opened: Opened;
  d: PlanRequirements;
  source: PlanSource;
  changes: RequirementChanges;
  onClose: () => void;
}

/** A requirement's details, or a suggestion's, kept up to date as the requirements change: it closes once the
 * requirement leaves the list, or the suggestion is decided. The answer dialog takes its place while an answer is
 * written, starting from the requirement as it was then; so does the list of hypotheses to choose from while the ones
 * that support it are changed, and then the details are back. */
export function RequirementDetails({
  opened,
  d,
  source,
  changes,
  onClose,
}: RequirementDetailsProps): ReactElement | null {
  const { team } = source;
  const [answering, setAnswering] = useState<PlanRequirement | null>(null);
  const [supporting, setSupporting] = useState(false);
  const shown = shownOf(opened, d);
  const gone = !shown && !answering;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (answering)
    return (
      <AnswerDialog
        requirement={answering}
        team={team}
        current={(teamId) => (teamId ? answering.team_answer : answering.answer)}
        onSave={(a) => changes.answer(answering.id, a)}
        onClose={onClose}
      />
    );
  if (!shown) return null;
  if (shown.kind === "suggestion")
    return <SuggestionDetails s={shown.s} adds={d.adds} full={fullFor(d)} changes={changes} onClose={onClose} />;
  const { r, n } = shown;
  if (supporting) return <SupportDialog source={source} r={r} n={n} onClose={() => setSupporting(false)} />;
  return (
    <RequirementView r={r} n={n} team={team} onAnswer={d.answers ? () => setAnswering(r) : undefined} onClose={onClose}>
      <SupportingHypotheses source={source} requirementId={r.id} onChange={() => setSupporting(true)} />
    </RequirementView>
  );
}

interface RequirementViewProps {
  r: PlanRequirement;
  /** Its place on the list. */
  n: number;
  team: PlanTeam;
  /** Write the team's answer, for someone who answers. */
  onAnswer?: () => void;
  onClose: () => void;
  /** The hypotheses that support it. */
  children: ReactNode;
}

/** A requirement on the list: what it asks and where it stands for the team, its answers, why it matters, and the
 * hypotheses that would help answer it. */
function RequirementView({ r, n, team, onAnswer, onClose, children }: RequirementViewProps): ReactElement {
  const standing = standingHere(r);
  const whose = standingWhose(r, team.name);
  return (
    <Modal
      title={`Requirement ${n}`}
      onClose={onClose}
      footer={
        <>
          <span className="grow" />
          {onAnswer && (
            <Button variant="primary" onClick={onAnswer}>
              {r.team_answer ? `Change the answer for ${team.name}` : `Answer for ${team.name}`}
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="plan-details">
        <p className="plan-details-text">{r.text}</p>
        <p className="plan-details-standing">
          <span className={standing.badge}>{standing.label}</span>
          {whose && ` ${whose}`}
        </p>
        <Part title={`The answer for ${team.name}`}>
          <AnswerText a={r.team_answer} none={`Not answered for ${team.name} yet.`} />
        </Part>
        <Part title="The incident's answer">
          <AnswerText a={r.answer} none="Not answered yet." />
        </Part>
        <Why why={r.why} />
        <Part title="Hypotheses that would help answer it">{children}</Part>
      </div>
    </Modal>
  );
}

interface SuggestionDetailsProps {
  s: SuggestedRequirement;
  adds: boolean;
  full: boolean;
  changes: RequirementChanges;
  onClose: () => void;
}

/** A suggestion: what it asks and why, who suggested it, and who decides; Approve and Decline for Management,
 * Withdraw for whoever suggested it. A decision closes the dialog. */
function SuggestionDetails({ s, adds, full, changes, onClose }: SuggestionDetailsProps): ReactElement {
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
          {adds && <DecideButtons id={s.id} full={full} changes={closing} describedBy={textId} />}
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
