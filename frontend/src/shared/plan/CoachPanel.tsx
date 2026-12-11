// The coach on a team's plan (SPEC 5), opened from the plan's heading: it reviews the plan, or answers a question
// about it. Its checks need no model; its observations, its other reading of the facts and its answers do. It never
// changes the plan: a check's button opens the plan's own dialog, filled in, for the reader to send or not. While the
// coach is paused, that is the one thing it says of its state, at the top.
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Sparkles } from "lucide-react";
import { useLabels } from "../auth";
import { usePlanRequirements } from "../requirements/data";
import type { PlanCoach } from "../types";
import { Callout } from "../ui/Callout";
import { Drawer } from "../ui/Drawer";
import { QueryView } from "../ui/QueryView";
import { Term } from "../ui/Term";
import { CoachAsk, type Draft } from "./CoachAsk";
import type { CheckContext } from "./coachChecks";
import { citedWords } from "./coachCited";
import { usePlanCoach } from "./coachData";
import { CoachReview } from "./CoachReview";
import { coachBlocks, MODE_LABEL, pausedText, type CoachNow, type StateNames } from "./coachStates";
import { usePlanTop } from "./data";
import { usePlanList, type PlanSource } from "./listData";
import { PlanDialogs, type PlanDialog } from "./PlanDialogs";
import "./plan-coach.css";

export interface CoachPanelProps {
  source: PlanSource;
  /** The question being written, kept while the panel is closed. */
  draft: Draft;
  onClose: () => void;
}

/** A dialog a check opened, and the check (its key). */
interface Opened {
  dialog: PlanDialog;
  from: string;
}

/** The coach's panel over the plan, and the plan's dialog a check opened from it. */
export function CoachPanel({ source, draft, onClose }: CoachPanelProps): ReactElement {
  const labels = useLabels();
  const { query, waits } = usePlanCoach(source.planKey, source.team.id);
  const list = usePlanList(source.planKey, source.team.id).data;
  const top = usePlanTop(source.planKey, source.team.id).data;
  const requirements = usePlanRequirements(source.listKey, source.team.id).data?.requirements;
  const ctx: CheckContext = {
    list,
    assumptions: top?.assumptions,
    requirements,
    management: labels.management || "Management",
  };
  const words = useMemo(
    () => citedWords({ list, known: top ? [...top.facts, ...top.assumptions] : undefined, requirements }),
    [list, top, requirements],
  );
  const names: StateNames = {
    intel: labels.intel_cell || "Intel cell",
    investigation: (labels.investigation || "Investigation").toLowerCase(),
  };
  const pausedId = useId();
  const [opened, setOpened] = useState<Opened | null>(null);
  useFocusOnCheck(opened);
  const panelState = (c: PlanCoach): ReactElement => {
    const now: CoachNow = { coach: c, waits, readFailed: query.isError };
    const blocks = coachBlocks(now, names);
    const shared = { now, blocks, names, source, words, recheck: () => void query.refetch() };
    return (
      <>
        {c.paused && (
          <Callout tone="warn" id={pausedId}>
            {pausedText(names)}
          </Callout>
        )}
        <CoachReview {...shared} pausedId={pausedId} ctx={ctx} onAct={(dialog, from) => setOpened({ dialog, from })} />
        <CoachAsk {...shared} draft={draft} />
      </>
    );
  };
  return (
    <>
      <Drawer label="Coach" head={<Head coach={query.data} />} onClose={onClose} className="plan-coach">
        <p className="plan-meta">
          The <Term id="coach">coach</Term> reads this {(labels.workspace || "team").toLowerCase()}&apos;s plan, and
          nothing else. It suggests; nothing on the plan changes until someone acts on a suggestion.
        </p>
        <QueryView query={query} errorTitle="Could not load the coach">
          {panelState}
        </QueryView>
      </Drawer>
      {opened && list && (
        <PlanDialogs dialog={opened.dialog} source={source} list={list} onClose={() => setOpened(null)} />
      )}
    </>
  );
}

/** When a dialog a check opened closes and the focus has nowhere to go (the check's button went as the plan took in
 * what the dialog sent), the focus comes to the check itself. */
function useFocusOnCheck(opened: Opened | null): void {
  const from = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (opened) {
      from.current = opened.from;
      return;
    }
    const key = from.current;
    from.current = null;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!key || !lost) return;
    const items = document.querySelectorAll<HTMLElement>(".plan-coach [data-check]");
    [...items].find((item) => item.dataset.check === key)?.focus();
  }, [opened]);
}

/** The panel's title, and the coach's mode once it is known. */
function Head({ coach }: { coach: PlanCoach | undefined }): ReactElement {
  return (
    <>
      <Sparkles size={16} aria-hidden className="plan-coach-icon" />
      <h2>Coach</h2>
      {coach && <span className="badge badge-coach">{MODE_LABEL[coach.mode]}</span>}
    </>
  );
}
