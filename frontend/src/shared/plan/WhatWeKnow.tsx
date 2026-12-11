import { useRef, useState, type ReactElement } from "react";
import { plural } from "../format";
import type { KnownKind, PlanKnown, PlanKnownQuestion, PlanTop } from "../types";
import { Button } from "../ui/Button";
import { AddLine } from "./bits";
import type { PlanChanges } from "./data";
import { KnownRow } from "./KnownRow";
import { usePlanList, type PlanSource } from "./listData";
import { PlanBlock } from "./PlanBlock";
import { PlanDialogs } from "./PlanDialogs";
import { standingOf, type QuestionStanding } from "./questions";
import { useFocusKept } from "./useFocusKept";

/** The newest items each list shows before Show all. */
const SHOWN = 5;

interface WhatWeKnowProps {
  top: PlanTop;
  changes: PlanChanges;
  source: PlanSource;
}

/** What the team knows, as facts and assumptions side by side. Each list adds at its top, where the newest item
 * shows, and shows its newest five, so the block keeps its size however long the lists grow. */
export function WhatWeKnow({ top, changes, source }: WhatWeKnowProps): ReactElement {
  const { facts, assumptions, decides } = top;
  // the assumption being turned into a question, whose dialog needs to know what the question can sit under
  const [asking, setAsking] = useState<PlanKnown | null>(null);
  const list = usePlanList(source.planKey, source.team.id).data;
  const standing = (q: PlanKnownQuestion): QuestionStanding => {
    const listed = list?.questions.find((x) => x.id === q.id);
    return listed ? standingOf(listed) : q.status;
  };
  const shared = { changes, decides, onAsk: list && setAsking, standing };
  const empty = facts.length === 0 && assumptions.length === 0;
  return (
    <PlanBlock
      id="know"
      title="What we know"
      className="plan-know-block"
      summary={empty ? undefined : `${plural(facts.length, "fact")} · ${plural(assumptions.length, "assumption")}`}
    >
      <div className="plan-know">
        <KnowList kind="fact" items={facts} {...shared} />
        <KnowList kind="assumption" items={assumptions} {...shared} />
      </div>
      {asking && list && (
        <PlanDialogs
          dialog={{ kind: "question", tests: asking }}
          source={source}
          list={list}
          onClose={() => setAsking(null)}
        />
      )}
    </PlanBlock>
  );
}

const NONE: Readonly<Record<KnownKind, string>> = {
  fact: "No facts yet. Add what the team has confirmed; its source can follow.",
  assumption: "No assumptions yet. Write down what the team takes for granted, so that it can be tested.",
};

/** The list's items: those still standing first, newest first, then the assumptions ruled out. */
function inOrder(items: readonly PlanKnown[]): PlanKnown[] {
  return [...items.filter((i) => !i.ruled_out), ...items.filter((i) => i.ruled_out)];
}

interface KnowListProps {
  kind: KnownKind;
  items: readonly PlanKnown[];
  changes: PlanChanges;
  /** Whether the reader changes the plan directly. */
  decides: boolean;
  /** Turn an assumption into a question; none until the plan's lists have loaded. */
  onAsk: ((item: PlanKnown) => void) | undefined;
  /** Where the question that tests an assumption stands. */
  standing: (q: PlanKnownQuestion) => QuestionStanding;
}

function KnowList({ kind, items, ...shared }: KnowListProps): ReactElement {
  const { changes } = shared;
  const heading = useRef<HTMLHeadingElement | null>(null);
  const keepsFocus = useFocusKept(heading);
  const [all, setAll] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const ordered = inOrder(items);
  const shown = all ? ordered : ordered.slice(0, SHOWN);
  const title = kind === "fact" ? "Facts" : "Assumptions";
  return (
    <div className="plan-know-col" {...keepsFocus}>
      <h3 className="plan-sub" ref={heading} tabIndex={-1}>
        {title}
      </h3>
      <AddLine
        label={kind === "fact" ? "Add a fact" : "Add an assumption"}
        onAdd={async (text) => setFresh((await changes.addKnown(kind, text)).id)}
      />
      {items.length === 0 ? (
        <p className="plan-none">{NONE[kind]}</p>
      ) : (
        <ul className="plan-know-list" aria-label={title}>
          {shown.map((i) => (
            <KnownRow key={i.id} item={i} fresh={i.id === fresh} {...shared} />
          ))}
        </ul>
      )}
      {items.length > SHOWN && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the newest five" : `Show all ${items.length}`}
        </Button>
      )}
    </div>
  );
}
