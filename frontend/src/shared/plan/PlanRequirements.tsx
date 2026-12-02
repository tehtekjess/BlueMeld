// The incident's requirements on a team's plan (SPEC 2.21, 8): the list in order with where each stands for this
// team, the suggestions waiting for approval, Suggest (or Add), and a requirement's details.
import { useState, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { useLabels } from "../auth";
import { plural } from "../format";
import {
  usePlanRequirements,
  useRequirementChanges,
  type RequirementChanges,
  type RequirementsKey,
} from "../requirements/data";
import { RequirementDialog } from "../requirements/RequirementDialog";
import { confidenceLabel, FULL_NOTE, statusBadge, statusLabel } from "../requirements/words";
import type { PlanRequirement, PlanRequirements as PlanList } from "../types";
import { Button } from "../ui/Button";
import { QueryView } from "../ui/QueryView";
import { PlanBlock } from "./PlanBlock";
import { fullFor, PlanSuggestions } from "./PlanSuggestions";
import { RequirementDetails, type Opened, type PlanTeam } from "./RequirementDetails";
import "./plan-requirements.css";

/** The requirements the list shows before Show all. */
const SHOWN = 7;

/** Whether a requirement is answered for this team: by its own answer, or the incident's current one. */
export function answeredHere(r: PlanRequirement): boolean {
  return !!r.team_answer || r.status === "answered";
}

/** Where a requirement stands for this team, in words and as a badge: answered when the team has its own answer,
 * otherwise as the incident's status says ("Needs a fresh answer" for one opened again after an answer). */
export function standingHere(r: PlanRequirement): { label: string; badge: string } {
  if (r.team_answer) return { label: "Answered", badge: statusBadge("answered") };
  return { label: statusLabel(r), badge: statusBadge(r.status) };
}

/** A space that doesn't break a line. */
const NBSP = "\u00a0";

/** "4 requirements · 2 answered · 1 suggested"; each part, and the dot after it, stays on one line. */
function summaryOf(d: PlanList): string {
  const answered = d.requirements.filter(answeredHere).length;
  const said = [plural(d.requirements.length, "requirement"), `${answered} answered`];
  if (d.suggestions.length) said.push(`${d.suggestions.length} suggested`);
  return said.map((part) => part.replaceAll(" ", NBSP)).join(`${NBSP}· `);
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
  const full = fullFor(d);
  return (
    <Button size="sm" icon={<Plus size={14} />} disabled={full} title={full ? FULL_NOTE : undefined} onClick={onClick}>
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
 * them. While Management's list is full, it says so. */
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
              onOpen={() => onOpen({ kind: "requirement", id: r.id })}
            />
          ))}
        </ol>
      )}
      {reqs.length > SHOWN && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the first seven" : `Show all ${reqs.length}`}
        </Button>
      )}
      {fullFor(d) && <p className="plan-meta">{FULL_NOTE}</p>}
      <PlanSuggestions d={d} full={fullFor(d)} changes={changes} onOpen={(id) => onOpen({ kind: "suggestion", id })} />
    </div>
  );
}

/** "Answered for Blue team 1 · Medium confidence", or for the incident; "Not answered yet" while it is open. */
function answerMeta(r: PlanRequirement, teamName: string): string {
  const a = r.team_answer ?? r.answer;
  if (!a) return "Not answered yet";
  const whose = r.team_answer ? `Answered for ${teamName}` : "Answered for the incident";
  return a.confidence ? `${whose} · ${confidenceLabel(a.confidence)}` : whose;
}

/** One requirement: its place, what it asks, where it stands for this team; the whole line opens its details. */
interface RequirementLineProps {
  r: PlanRequirement;
  n: number;
  teamName: string;
  onOpen: () => void;
}

function RequirementLine({ r, n, teamName, onOpen }: RequirementLineProps): ReactElement {
  const standing = standingHere(r);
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
          <span className="plan-meta">{answerMeta(r, teamName)}</span>
        </span>
        <span className={standing.badge}>{standing.label}</span>
      </button>
    </li>
  );
}
