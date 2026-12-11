// The incident's requirements on a team's plan (SPEC 2.21, 8): the list in order with where each stands for this
// team, the suggestions waiting for approval, Suggest (or Add), and a requirement's details.
import { useState, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { useLabels } from "../auth";
import { plural } from "../format";
import { usePlanRequirements, useRequirementChanges, type RequirementChanges } from "../requirements/data";
import { RequirementDialog } from "../requirements/RequirementDialog";
import { confidenceLabel, FULL_NOTE } from "../requirements/words";
import type { PlanList, PlanRequirement, PlanRequirements as RequirementsHere } from "../types";
import { Button } from "../ui/Button";
import { QueryView } from "../ui/QueryView";
import { usePlanList, type PlanSource } from "./listData";
import { PlanBlock } from "./PlanBlock";
import { fullFor, PlanSuggestions } from "./PlanSuggestions";
import { servingRequirement, servingWords } from "./questions";
import { RequirementDetails, type Opened } from "./RequirementDetails";
import { answeredHere, standingHere } from "./standing";
import { useInvestigationNoun, type InvestigationNoun } from "./useInvestigationNoun";
import "./plan-requirements.css";

/** The requirements the list shows before Show all. */
const SHOWN = 7;

/** A space that doesn't break a line. */
const NBSP = "\u00a0";

/** "4 requirements · 2 answered · 1 suggested". */
function summaryOf(d: RequirementsHere): string {
  const answered = d.requirements.filter(answeredHere).length;
  const said = [plural(d.requirements.length, "requirement"), `${answered} answered`];
  if (d.suggestions.length) said.push(`${d.suggestions.length} suggested`);
  return unbroken(said);
}

/** Parts of a line with a dot between them; each part, and the dot after it, stays on one line. */
function unbroken(parts: readonly string[]): string {
  return parts.map((part) => part.replaceAll(" ", NBSP)).join(`${NBSP}· `);
}

/** What Management needs to know, on a team's plan: each requirement in order with where it stands for the team,
 * the suggestions waiting, and a way to suggest one (or add one, for Management). A requirement opens to why it
 * matters and its answers. */
export function PlanRequirements({ source }: { source: PlanSource }): ReactElement {
  const { listKey, team } = source;
  const labels = useLabels();
  const q = usePlanRequirements(listKey, team.id);
  const list = usePlanList(source.planKey, team.id).data;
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
          {(data) => (
            <RequirementLists d={data} list={list} teamName={team.name} changes={changes} onOpen={setOpened} />
          )}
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
        <RequirementDetails opened={opened} d={d} source={source} changes={changes} onClose={() => setOpened(null)} />
      )}
    </>
  );
}

/** Suggest a requirement, or (for Management) add one, until the list holds as many as it may. */
function AddButton({ d, onClick }: { d: RequirementsHere; onClick: () => void }): ReactElement {
  const full = fullFor(d);
  return (
    <Button size="sm" icon={<Plus size={14} />} disabled={full} title={full ? FULL_NOTE : undefined} onClick={onClick}>
      {d.adds ? "Add a requirement" : "Suggest a requirement"}
    </Button>
  );
}

interface ListsProps {
  d: RequirementsHere;
  /** What the plan lists; none until it has loaded. */
  list: PlanList | undefined;
  teamName: string;
  changes: RequirementChanges;
  onOpen: (o: Opened) => void;
}

/** The requirements in order, folded after the first few, then the suggestions waiting; with neither, who sets
 * them. While Management's list is full, it says so. */
function RequirementLists({ d, list, teamName, changes, onOpen }: ListsProps): ReactElement {
  const labels = useLabels();
  const noun = useInvestigationNoun();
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
              meta={[answerMeta(r, teamName), unbroken(servedBy(r, list, noun))].filter(Boolean).join(" · ")}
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

/** What on this plan would help answer it: "2 hypotheses", "3 questions still open"; nothing until the plan's list has
 * loaded. To stay one short line, it leaves the hypotheses out once investigations work their questions. */
function servedBy(r: PlanRequirement, list: PlanList | undefined, noun: InvestigationNoun): string[] {
  if (!list) return [];
  const serving = servingRequirement(list, r.id);
  const words = servingWords(serving.investigations ? { ...serving, hypotheses: 0 } : serving, noun);
  return words.length ? words : ["Nothing on the plan for it yet"];
}

/** One requirement: its place, what it asks, where it stands for this team; the whole line opens its details. */
interface RequirementLineProps {
  r: PlanRequirement;
  n: number;
  /** The line under its words. */
  meta: string;
  onOpen: () => void;
}

function RequirementLine({ r, n, meta, onOpen }: RequirementLineProps): ReactElement {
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
          <span className="plan-meta">{meta}</span>
        </span>
        <span className={standing.badge}>{standing.label}</span>
      </button>
    </li>
  );
}
