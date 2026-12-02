// The incident's requirements on a team's plan (SPEC 2.21, 8): the list in order with where each stands for this
// team, the suggestions waiting for approval, Suggest (or Add), and a requirement's details.
import { useId, useState, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { useLabels, useMe } from "../auth";
import { ago, plural } from "../format";
import {
  usePlanRequirements,
  useRequirementChanges,
  type RequirementChanges,
  type RequirementsKey,
} from "../requirements/data";
import { RequirementDialog } from "../requirements/RequirementDialog";
import { DecideButtons, WithdrawButton } from "../requirements/SuggestionsPanel";
import { confidenceLabel } from "../requirements/words";
import type { PlanRequirement, PlanRequirements as PlanList, SuggestedRequirement } from "../types";
import { Button } from "../ui/Button";
import { QueryView } from "../ui/QueryView";
import { PlanBlock } from "./PlanBlock";
import { RequirementDetails, type Opened, type PlanTeam } from "./RequirementDetails";
import "./plan-requirements.css";

/** The requirements the list shows before Show all. */
const SHOWN = 7;
/** The most requirements an incident keeps open (SPEC 2.19). */
const MAX_REQUIREMENTS = 20;

/** Whether a requirement is answered for this team: by its own answer, or the incident's. */
export function answeredHere(r: PlanRequirement): boolean {
  return !!(r.team_answer ?? r.answer);
}

/** "4 requirements · 2 answered · 1 waiting for approval". */
function summaryOf(d: PlanList): string {
  const answered = d.requirements.filter(answeredHere).length;
  const said = [plural(d.requirements.length, "requirement"), `${answered} answered`];
  if (d.suggestions.length) said.push(`${d.suggestions.length} waiting for approval`);
  return said.join(" · ");
}

interface PlanRequirementsProps {
  /** The bundle's key of the requirements list: a change to the requirements reloads this block with it. */
  listKey: RequirementsKey;
  team: PlanTeam;
}

/** What Management needs to know, on a team's plan: each requirement in order with where it stands for the team,
 * the suggestions waiting, and a way to suggest one (or add one, for Management). A requirement opens to why it
 * matters and its answers. */
export function PlanRequirements({ listKey, team }: PlanRequirementsProps): ReactElement {
  const labels = useLabels();
  const q = usePlanRequirements(listKey, team.id);
  const changes = useRequirementChanges(listKey);
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const d = q.data;
  return (
    <>
      <PlanBlock
        id="requirements"
        title={`What ${labels.management} needs to know`}
        className="plan-req-block"
        summary={d && (d.requirements.length || d.suggestions.length) ? summaryOf(d) : undefined}
        actions={d && <AddButton d={d} onClick={() => setAdding(true)} />}
      >
        <QueryView query={q} errorTitle="Could not load the requirements">
          {(data) => <RequirementLists d={data} teamName={team.name} changes={changes} onOpen={setOpened} />}
        </QueryView>
      </PlanBlock>
      {adding && d && (
        <RequirementDialog
          suggesting={!d.adds}
          existing={[...d.requirements, ...d.suggestions]}
          onSave={changes.add}
          onClose={() => setAdding(false)}
        />
      )}
      {opened && d && (
        <RequirementDetails opened={opened} d={d} team={team} changes={changes} onClose={() => setOpened(null)} />
      )}
    </>
  );
}

/** Suggest a requirement, or (for Management) add one, until the list holds as many as it may. */
function AddButton({ d, onClick }: { d: PlanList; onClick: () => void }): ReactElement {
  const full = d.adds && d.requirements.length >= MAX_REQUIREMENTS;
  return (
    <Button
      size="sm"
      icon={<Plus size={14} />}
      disabled={full}
      title={full ? `Keep to ${MAX_REQUIREMENTS} requirements: close one first` : undefined}
      onClick={onClick}
    >
      {d.adds ? "Add a requirement" : "Suggest a requirement"}
    </Button>
  );
}

interface ListsProps {
  d: PlanList;
  teamName: string;
  changes: RequirementChanges;
  onOpen: (o: Opened) => void;
}

/** The requirements in order, folded after the first few, then the suggestions waiting; with neither, who sets
 * them. */
function RequirementLists({ d, teamName, changes, onOpen }: ListsProps): ReactElement {
  const labels = useLabels();
  const [all, setAll] = useState(false);
  const reqs = d.requirements;
  if (!reqs.length && !d.suggestions.length)
    return <p className="plan-none">No requirements yet. {labels.management} sets them; anyone can suggest one.</p>;
  return (
    <div className="col plan-req-lists">
      {reqs.length > 0 && (
        <ol className="plan-req-list" aria-label="Requirements">
          {(all ? reqs : reqs.slice(0, SHOWN)).map((r, i) => (
            <RequirementLine
              key={r.id}
              r={r}
              n={i + 1}
              teamName={teamName}
              onOpen={() => onOpen({ kind: "requirement", r, n: i + 1 })}
            />
          ))}
        </ol>
      )}
      {reqs.length > SHOWN && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the first seven" : `Show all ${reqs.length}`}
        </Button>
      )}
      {d.suggestions.length > 0 && (
        <ul className="plan-req-list" aria-label="Suggested requirements">
          {d.suggestions.map((s) => (
            <SuggestionLine
              key={s.id}
              s={s}
              adds={d.adds}
              changes={changes}
              onOpen={() => onOpen({ kind: "suggestion", s })}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Answered for Blue team 1 · Medium confidence", or for the incident; nothing while it is open. */
function answerMeta(r: PlanRequirement, teamName: string): string | null {
  const a = r.team_answer ?? r.answer;
  if (!a) return null;
  const whose = r.team_answer ? `Answered for ${teamName}` : "Answered for the incident";
  return a.confidence ? `${whose} · ${confidenceLabel(a.confidence)}` : whose;
}

/** One requirement: its place, what it asks, where it stands for this team; it opens to its details. */
interface RequirementLineProps {
  r: PlanRequirement;
  n: number;
  teamName: string;
  onOpen: () => void;
}

function RequirementLine({ r, n, teamName, onOpen }: RequirementLineProps): ReactElement {
  const answered = answeredHere(r);
  const meta = answerMeta(r, teamName);
  return (
    <li className="plan-req">
      <button type="button" className="plan-req-main" onClick={onOpen}>
        <span className="plan-req-n" aria-hidden>
          {n}
        </span>
        <span className="plan-req-body">
          <span className="plan-req-text">
            <span className="sr-only">Requirement {n}: </span>
            {r.text}
          </span>
          {meta && <span className="plan-meta">{meta}</span>}
        </span>
      </button>
      <span className={answered ? "badge badge-ok" : "badge badge-warn"}>{answered ? "Answered" : "Open"}</span>
    </li>
  );
}

interface SuggestionLineProps {
  s: SuggestedRequirement;
  adds: boolean;
  changes: RequirementChanges;
  onOpen: () => void;
}

/** A suggestion waiting: what it asks, who suggested it; Approve and Decline for Management, Withdraw for whoever
 * suggested it. It opens to its details. */
function SuggestionLine({ s, adds, changes, onOpen }: SuggestionLineProps): ReactElement {
  const mine = s.by.id === useMe().user.id;
  const textId = useId();
  return (
    <li className="plan-req suggested">
      <button type="button" className="plan-req-main" onClick={onOpen}>
        <span className="plan-req-n" aria-hidden>
          +
        </span>
        <span className="plan-req-body">
          <span className="plan-req-text" id={textId}>
            <span className="sr-only">Suggested requirement: </span>
            {s.text}
          </span>
          <span className="plan-meta">
            Suggested by {mine ? "you" : (s.by.name ?? "someone")}, {ago(s.at)}
          </span>
        </span>
      </button>
      <span className="badge badge-accent">Waiting for approval</span>
      {(adds || mine) && (
        <div className="plan-row-actions plan-req-actions">
          {adds ? (
            <DecideButtons id={s.id} changes={changes} describedBy={textId} />
          ) : (
            <WithdrawButton id={s.id} changes={changes} describedBy={textId} />
          )}
        </div>
      )}
    </li>
  );
}
