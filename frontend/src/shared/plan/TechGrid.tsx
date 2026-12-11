// The technical questions of a question's investigation plan (SPEC 2.21), as one grid: the question, its TTPs, its
// sources, and for each source its queries or actions, what each looks for, and what came of it. On a narrow screen each
// technical question is a card.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Plus } from "lucide-react";
import { plural } from "../format";
import type { InvestigationPlan, TechQuestion } from "../types";
import { Button } from "../ui/Button";
import { Empty } from "../ui/Empty";
import type { PlanSource } from "./listData";
import { useAddressedId } from "./planPlace";
import { TechEditor } from "./TechEditor";
import { TechEntry, type TechEntryHandle } from "./TechEntry";
import { TechRow } from "./TechRow";
import { useTechChanges } from "./techData";
import { outcomeCounts, stepsOf } from "./techState";
import { shownRows, TechWorkProvider, useOpenPart, type OpenPart } from "./techWork";
import { useFocusKept } from "./useFocusKept";
import { WorkedInDialogs } from "./WorkedInDialogs";

export interface TechGridProps {
  plan: InvestigationPlan;
  source: PlanSource;
  /** The question has left the plan: nothing can be saved. */
  gone: boolean;
  /** Link investigations to the question. */
  onLink: () => void;
}

const TITLE_ID = "plan-tech-title";

export function TechGrid({ plan, source, gone, onLink }: TechGridProps): ReactElement {
  const [typing, setTyping] = useState(false);
  const { asking, ...part } = useOpenPart(typing);
  const changes = useTechChanges(source, plan.question.id);
  const title = useRef<HTMLHeadingElement | null>(null);
  const entry = useRef<TechEntryHandle | null>(null);
  const keepsFocus = useFocusKept(title);
  const works = plan.works && !gone;
  // the question's own answer is the main thing to do for someone who answers it, until it has one
  const answering = plan.decides && plan.question.status !== "answered";
  return (
    <TechWorkProvider value={{ ...part, works, saves: !gone, changes }}>
      <section className="plan-tech-section" aria-labelledby={TITLE_ID} {...keepsFocus}>
        <div className="plan-section-head">
          <h2 id={TITLE_ID} ref={title} tabIndex={-1}>
            Technical questions
          </h2>
          <span className="plan-meta">{countsOf(plan.rows)}</span>
          <span className="spacer" />
          {works && (
            <Button
              variant={answering || part.open ? "default" : "primary"}
              icon={<Plus size={15} />}
              onClick={() => entry.current?.focus()}
            >
              Add a technical question
            </Button>
          )}
        </div>
        <div className="panel plan-tech">
          <WorkedInDialogs plan={plan} source={source} changes={changes} onLink={onLink}>
            <TechRows rows={plan.rows} works={works} open={part.open} />
          </WorkedInDialogs>
          {(works || (plan.works && typing)) && <TechEntry ref={entry} onTyping={setTyping} />}
        </div>
      </section>
      {asking}
    </TechWorkProvider>
  );
}

/** "4 technical questions · 1 answered · 7 queries and actions: 1 found something, 2 not started". */
function countsOf(rows: readonly TechQuestion[]): string {
  if (rows.length === 0) return "";
  const answered = rows.filter((t) => t.answer).length;
  const steps = rows.flatMap(stepsOf);
  const ran = `${plural(steps.length, "query or action", "queries and actions")}: ${outcomeCounts(steps)}`;
  return [plural(rows.length, "technical question"), `${answered} answered`, steps.length > 0 && ran]
    .filter(Boolean)
    .join(" · ");
}

interface TechRowsProps {
  rows: readonly TechQuestion[];
  works: boolean;
  open: OpenPart | null;
}

/** The technical questions in order, the one that is open whole as its editor. */
function TechRows({ rows, works, open }: TechRowsProps): ReactElement {
  const addressed = useAddressedRow(rows);
  const shown = shownRows(rows, open);
  if (shown.length === 0) return <NoRows works={works} />;
  return (
    <>
      <Columns />
      <ol className="plan-tech-list" aria-labelledby={TITLE_ID}>
        {shown.map((t, i) =>
          open?.kind === "row" && open.row.id === t.id ? (
            <TechEditor key={t.id} open={open} now={rows.find((r) => r.id === t.id)} n={i + 1} />
          ) : (
            <TechRow key={t.id} t={t} n={i + 1} addressed={addressed === t.id} />
          ),
        )}
      </ol>
    </>
  );
}

/** The names of the columns, over the grid on a wide screen; each cell says its own for those who can't see them. */
function Columns(): ReactElement {
  return (
    <div className="plan-tech-cols" aria-hidden>
      <span>Technical question</span>
      <span>TTP</span>
      <span>Source</span>
      <span>Query or action</span>
      <span>Looking for</span>
      <span>Result</span>
    </div>
  );
}

function NoRows({ works }: { works: boolean }): ReactElement {
  return (
    <Empty title="No technical questions yet" term="technical_question">
      {works
        ? "Write the first one below: what you would look up, where, and with what. The rest can follow."
        : "The team writes them here, with where it looks and what it finds."}
    </Empty>
  );
}

/** The technical question that the address names (`#prw_…`), scrolled to once it is drawn; a change to the plan doesn't
 * scroll to it again. */
function useAddressedRow(rows: readonly TechQuestion[]): string {
  const id = useAddressedId();
  const there = rows.some((t) => t.id === id);
  useEffect(() => {
    if (!there) return;
    const row = document.getElementById(id);
    row?.scrollIntoView({ block: "start" });
    const focus = (): void => row?.querySelector<HTMLElement>("[tabindex='-1']")?.focus({ preventScroll: true });
    focus();
    // going Back to an address that names a row, the browser lets go of the focus once the page is drawn
    const again = window.setTimeout(() => {
      if (document.activeElement === document.body) focus();
    });
    return () => window.clearTimeout(again);
  }, [id, there]);
  return id;
}
