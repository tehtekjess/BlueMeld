// What on a team's plan would help answer a requirement, in its details (SPEC 2.21): how much there is, the hypotheses,
// and choosing which of them.
import { useState, type ReactElement } from "react";
import { Pencil } from "lucide-react";
import { toast } from "../toast";
import type { PlanHypothesis, PlanList, PlanQuestion, PlanRequirement } from "../types";
import { Button } from "../ui/Button";
import { FilterChecklist } from "../ui/FilterChecklist";
import { Modal } from "../ui/Modal";
import { QueryView } from "../ui/QueryView";
import { useSubmit } from "../ui/useSubmit";
import { StatusBadge } from "./badges";
import { sameIds, tacticGroups, tacticNameIn } from "./hypotheses";
import { useHypothesisChanges, usePlanList, type PlanSource } from "./listData";
import { answeredWords, questionCounts, servingRequirement, servingWords, standingOf } from "./questions";
import { VerdictBadge } from "./VerdictBadge";
import { useInvestigationNoun } from "./useInvestigationNoun";

/** How many lines show before Show all. */
const SHOWN = 5;

/** The hypotheses on the plan, in the matrix's order: those suggested aren't on it yet. */
function onThePlan(list: PlanList): PlanHypothesis[] {
  return tacticGroups(list).flatMap((g) => g.hypotheses.filter((h) => h.state === "current"));
}

interface SupportingHypothesesProps {
  source: PlanSource;
  requirementId: string;
  /** Choose which hypotheses support it. */
  onChange: () => void;
}

/** How much on the plan would help answer the requirement; its hypotheses, each with its tactic, how many of its
 * questions are answered and what testing has shown; and, for someone who decides, a button to change which they are. */
export function SupportingHypotheses({ source, requirementId, onChange }: SupportingHypothesesProps): ReactElement {
  const list = usePlanList(source.planKey, source.team.id);
  const noun = useInvestigationNoun();
  return (
    <QueryView query={list} errorTitle="Could not load the hypotheses">
      {(l) => {
        const all = onThePlan(l);
        const supporting = all.filter((h) => h.requirement_ids.includes(requirementId));
        const serving = servingRequirement(l, requirementId);
        const asked = l.questions.filter((q) => q.state === "current" && q.requirement?.id === requirementId);
        return (
          <div className="col plan-support">
            {serving.questions > 0 && <p className="plan-meta">{servingWords(serving, noun).join(" · ")}</p>}
            {supporting.length === 0 ? (
              <p className="plan-none">
                {all.length ? "No hypothesis would help answer it yet." : "The plan has no hypotheses yet."}
              </p>
            ) : (
              <FirstFew label="Hypotheses that would help answer it" rows={hypothesisLines(supporting, l)} />
            )}
            {asked.length > 0 && (
              <>
                <h4 className="plan-sub">Questions asked under it</h4>
                <FirstFew label="Questions asked under it" rows={asked.map(questionLine)} />
              </>
            )}
            {l.decides && all.length > 0 && (
              <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={onChange}>
                Choose hypotheses
              </Button>
            )}
          </div>
        );
      }}
    </QueryView>
  );
}

/** One line of what would help answer a requirement: its words, a line under them, and how it stands. */
interface Line {
  id: string;
  text: string;
  meta: string;
  badge: ReactElement;
}

/** The hypotheses, each with its tactic and how many of its questions are answered. */
function hypothesisLines(hypotheses: readonly PlanHypothesis[], list: PlanList): Line[] {
  const groups = tacticGroups(list);
  const askedOf = (h: PlanHypothesis): string =>
    answeredWords(questionCounts(list.questions.filter((q) => q.hypothesis_id === h.id)));
  return hypotheses.map((h) => ({
    id: h.id,
    text: h.text,
    meta: [tacticNameIn(groups, h.tactic), askedOf(h)].filter(Boolean).join(" · "),
    badge: <VerdictBadge verdict={h.verdict} />,
  }));
}

function questionLine(q: PlanQuestion): Line {
  return { id: q.id, text: q.text, meta: "", badge: <StatusBadge status={standingOf(q)} /> };
}

/** The first few, and Show all. */
function FirstFew({ label, rows }: { label: string; rows: readonly Line[] }): ReactElement {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="plan-support-list" aria-label={label}>
        {(all ? rows : rows.slice(0, SHOWN)).map((r) => (
          <li key={r.id} className="plan-support-item">
            <div className="plan-support-main">
              <div>{r.text}</div>
              {r.meta && <div className="plan-meta">{r.meta}</div>}
            </div>
            {r.badge}
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the first five" : `Show all ${rows.length}`}
        </Button>
      )}
    </>
  );
}

interface SupportDialogProps {
  source: PlanSource;
  r: PlanRequirement;
  /** Its place on the list. */
  n: number;
  onClose: () => void;
}

/** Choosing which of the plan's hypotheses support a requirement, from all of them under their tactics. What others tie
 * or untie meanwhile shows; only what the person ticks or unticks here is theirs. */
export function SupportDialog({ source, r, n, onClose }: SupportDialogProps): ReactElement {
  const list = usePlanList(source.planKey, source.team.id);
  const changes = useHypothesisChanges(source.planKey, source.team.id);
  const groups = list.data ? tacticGroups(list.data) : [];
  const items = list.data ? onThePlan(list.data) : [];
  const supporting = items.filter((h) => h.requirement_ids.includes(r.id)).map((h) => h.id);
  const [touched, setTouched] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  // one taken off the plan since the dialog opened can't be unticked, so it isn't sent
  const ids = items.map((h) => h.id).filter((id) => touched.get(id) ?? supporting.includes(id));
  const chosen = new Set(ids);
  const choose = (next: ReadonlySet<string>): void => {
    const flipped = items.filter((h) => next.has(h.id) !== chosen.has(h.id));
    setTouched(new Map([...touched, ...flipped.map((h) => [h.id, next.has(h.id)] as const)]));
  };
  const ready = !sameIds(ids, supporting);
  const save = useSubmit(
    async () => {
      await changes.support(r.id, ids);
      toast("Hypotheses saved");
      onClose();
    },
    { ready },
  );
  return (
    <Modal
      title={`Hypotheses for requirement ${n}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
            Save
          </Button>
        </>
      }
    >
      <div className="checklist-form">
        <p className="plan-details-text">{r.text}</p>
        <FilterChecklist
          legend="Hypotheses that would help answer it"
          legendHidden
          items={items.map((h) => ({ id: h.id, label: h.text, group: tacticNameIn(groups, h.tactic) }))}
          chosen={chosen}
          onChange={choose}
          find="Find a hypothesis"
          none="The plan has no hypotheses yet."
        />
      </div>
    </Modal>
  );
}
