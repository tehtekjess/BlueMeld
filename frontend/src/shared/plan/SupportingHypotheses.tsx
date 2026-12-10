// The hypotheses that support a requirement, in its details on a team's plan (SPEC 2.21), and choosing which do.
import { useState, type ReactElement } from "react";
import { Pencil } from "lucide-react";
import { toast } from "../toast";
import type { PlanHypothesis, PlanList, PlanRequirement } from "../types";
import { Button } from "../ui/Button";
import { FilterChecklist } from "../ui/FilterChecklist";
import { Modal } from "../ui/Modal";
import { QueryView } from "../ui/QueryView";
import { useSubmit } from "../ui/useSubmit";
import { sameIds, tacticGroups, tacticNameIn } from "./hypotheses";
import { useHypothesisChanges, usePlanList, type PlanSource } from "./listData";
import { VerdictBadge } from "./VerdictBadge";

/** The hypotheses shown before Show all. */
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

/** The hypotheses that support the requirement, each with its tactic and what testing has shown; and, for someone
 * who decides, a button to change which do. */
export function SupportingHypotheses({ source, requirementId, onChange }: SupportingHypothesesProps): ReactElement {
  const list = usePlanList(source.planKey, source.team.id);
  return (
    <QueryView query={list} errorTitle="Could not load the hypotheses">
      {(l) => {
        const all = onThePlan(l);
        const supporting = all.filter((h) => h.requirement_ids.includes(requirementId));
        return (
          <div className="col plan-support">
            {supporting.length === 0 ? (
              <p className="plan-none">
                {all.length ? "No hypothesis would help answer it yet." : "The plan has no hypotheses yet."}
              </p>
            ) : (
              <SupportList hypotheses={supporting} list={l} />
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

/** The first few, and Show all. */
function SupportList({ hypotheses, list }: { hypotheses: readonly PlanHypothesis[]; list: PlanList }): ReactElement {
  const [all, setAll] = useState(false);
  const groups = tacticGroups(list);
  return (
    <>
      <ul className="plan-support-list" aria-label="Hypotheses that would help answer it">
        {(all ? hypotheses : hypotheses.slice(0, SHOWN)).map((h) => (
          <li key={h.id} className="plan-support-item">
            <div className="plan-support-main">
              <div>{h.text}</div>
              <div className="plan-meta">{tacticNameIn(groups, h.tactic)}</div>
            </div>
            <VerdictBadge verdict={h.verdict} />
          </li>
        ))}
      </ul>
      {hypotheses.length > SHOWN && (
        <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the first five" : `Show all ${hypotheses.length}`}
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
