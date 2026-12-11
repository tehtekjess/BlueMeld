// The questions on its team's plan that an investigation serves (SPEC 2.21), each with where it stands, what it sits
// under and the technical questions the investigation works; and linking it to others, or unlinking it.
import { useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Link2, X } from "lucide-react";
import { plural } from "../format";
import { toast } from "../toast";
import type { BoardPlan as Plan, BoardPlanQuestion, PlanInvestigation } from "../types";
import { Button } from "../ui/Button";
import { Confirm } from "../ui/Confirm";
import { QueryView } from "../ui/QueryView";
import { useSubmit } from "../ui/useSubmit";
import { StatusBadge } from "./badges";
import { useLinkChanges } from "./linkData";
import { LinkQuestions } from "./LinkQuestions";
import type { PlanSource } from "./listData";
import { questionPath } from "./planPlace";
import { standingOf } from "./questions";
import { useFocusKept } from "./useFocusKept";
import { useInvestigationNoun } from "./useInvestigationNoun";
import { WorkedRows } from "./WorkedRows";
import "./plan.css";
import "./plan-links.css";
import "./plan-worked.css";

/** Up to this many show; of more, FOLDED of them do until all are asked for, so none is folded away alone. */
const SHOW_ALL_UP_TO = 4;
const FOLDED = 3;

export interface BoardPlanProps {
  inv: Pick<PlanInvestigation, "id" | "number" | "title">;
  /** The questions it serves, as they load. */
  plan: UseQueryResult<Plan>;
  source: PlanSource;
  /** The reader may not change anything here, whatever the plan says. */
  locked?: boolean;
  /** The section around it, given its heading's parts. */
  children: (parts: BoardPlanParts) => ReactNode;
}

export interface BoardPlanParts {
  /** How many it serves; undefined until they have loaded, and for none. */
  count: number | undefined;
  /** The button that links it to a question; null for a reader who doesn't. */
  action: ReactNode;
  body: ReactElement;
}

/** The parts of an investigation's Plan section, for the section that the area draws. */
export function BoardPlan({ inv, plan, source, locked, children }: BoardPlanProps): ReactElement {
  const [linking, setLinking] = useState(false);
  const questions = plan.data?.questions ?? [];
  const links = !locked && (plan.data?.links ?? false);
  return (
    <>
      {children({
        count: questions.length || undefined,
        action: links && (
          <Button size="sm" variant="ghost" icon={<Link2 size={13} />} onClick={() => setLinking(true)}>
            Link a question
          </Button>
        ),
        body: (
          <QueryView query={plan} errorTitle="Could not load the plan's questions">
            {() => <Served questions={questions} inv={inv} source={source} links={links} />}
          </QueryView>
        ),
      })}
      {linking && (
        <LinkQuestions
          inv={inv}
          linked={questions.map((q) => q.id)}
          source={source}
          onClose={() => setLinking(false)}
        />
      )}
    </>
  );
}

interface ServedProps extends Pick<BoardPlanProps, "inv" | "source"> {
  questions: readonly BoardPlanQuestion[];
  /** The reader may unlink one. */
  links: boolean;
}

/** The ones it serves; or, for none, what linking it does. */
function Served({ questions, links, ...shared }: ServedProps): ReactElement {
  const box = useRef<HTMLDivElement | null>(null);
  const keepsFocus = useFocusKept(box);
  const noun = useInvestigationNoun();
  const [all, setAll] = useState(false);
  const folds = questions.length > SHOW_ALL_UP_TO;
  const shown = folds && !all ? questions.slice(0, FOLDED) : questions;
  return (
    <div ref={box} className="plan-served" tabIndex={-1} {...keepsFocus}>
      {questions.length === 0 ? (
        <p className="rsec-prompt">
          {links
            ? `This ${noun.one} serves no question on the plan yet. Link the ones it helps answer.`
            : `This ${noun.one} serves no question on the plan.`}
        </p>
      ) : (
        <ul className="plan-served-list" aria-label={`Questions on the plan this ${noun.one} serves`}>
          {shown.map((q) => (
            <ServedQuestion key={q.id} q={q} links={links} {...shared} />
          ))}
        </ul>
      )}
      {folds && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${questions.length}`}
        </Button>
      )}
    </div>
  );
}

const UNDER_LABEL: Readonly<Record<BoardPlanQuestion["under"]["kind"], string>> = {
  hypothesis: "Plan hypothesis", // the investigation has one of its own, on the same tab
  requirement: "Requirement",
};

function ServedQuestion({
  q,
  inv,
  source,
  links,
}: Omit<ServedProps, "questions"> & { q: BoardPlanQuestion }): ReactElement {
  const textId = useId();
  const under = `${UNDER_LABEL[q.under.kind]}: ${q.under.text}`;
  return (
    <li className="plan-served-one">
      <div className="plan-served-words">
        <Link id={textId} to={questionPath(source.at, q.id)}>
          {q.text}
        </Link>
        <span className="plan-meta plan-served-under" title={under}>
          {under}
        </span>
        <WorkedRows q={q} source={source} textId={textId} />
      </div>
      <StatusBadge status={standingOf(q)} />
      {links && <UnlinkButton q={q} invId={inv.id} source={source} textId={textId} />}
    </li>
  );
}

interface UnlinkButtonProps {
  q: BoardPlanQuestion;
  invId: string;
  source: PlanSource;
  /** The id of the question's words. */
  textId: string;
}

/** Unlinks a question. One whose technical questions the investigation works asks first, since it leaves those too. */
function UnlinkButton({ q, invId, source, textId }: UnlinkButtonProps): ReactElement {
  const changes = useLinkChanges(source.planKey, source.team.id);
  const [asking, setAsking] = useState(false);
  const send = async (): Promise<void> => {
    await changes.ofBoard(invId, { add: [], remove: [q.id] });
    toast("Question unlinked");
  };
  const unlink = useSubmit(send);
  const noun = useInvestigationNoun();
  const works = q.worked_rows.length;
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        icon={<X size={13} />}
        aria-label="Unlink the question"
        aria-describedby={textId}
        title="Unlink the question"
        busy={unlink.busy}
        onClick={() => (works > 0 ? setAsking(true) : void unlink.submit())}
      />
      {asking && (
        <Confirm
          title="Unlink the question?"
          body={`This ${noun.one} works ${plural(works, "technical question")} under it. Unlinked, it no longer does, and their results no longer cite its cards.`}
          confirmLabel="Unlink"
          onConfirm={send}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
