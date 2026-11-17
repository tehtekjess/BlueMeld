import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useLabels } from "@shared/auth";
import { plural } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { QuestionCard } from "@shared/questions/QuestionCard";
import { useRequirementNames } from "@shared/requirements/data";
import type { Question } from "@shared/types";
import { PageHead } from "./common/PageHead";
import { useQuestionList } from "./data";
import { ik } from "./keys";
import { AskTeam } from "./questions/AskTeam";

type Status = "open" | "answered" | "cant" | "";
type For = "intel" | "";

/** The Intel cell's questions: what teams asked the cell, and every team's open questions.
 * Intel answers here, and can ask a team about one of its boards. */
export function Questions(): ReactElement {
  const labels = useLabels();
  const qc = useQueryClient();
  const cell = labels.intel_cell;
  const [status, setStatus] = useState<Status>("open");
  const [forKind, setForKind] = useState<For>("intel");
  const [asking, setAsking] = useState(false);
  const list = useQuestionList(status, forKind);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ik.questions });
  };

  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <PageHead
        title="Questions"
        sub={`Questions teams asked the ${cell}, and what teams are still trying to find out. Teams see only their own questions.`}
      >
        <Button variant="primary" onClick={() => setAsking(!asking)}>
          {asking ? "Close" : "Ask a team"}
        </Button>
      </PageHead>
      {asking && (
        <AskTeam
          onDone={(asked) => {
            setAsking(false);
            // the questions just asked of several teams are for those teams: show them with every team's
            if (asked === "teams") {
              setForKind("");
              setStatus("");
            }
            refresh();
          }}
        />
      )}
      <div className="row-wrap" style={{ gap: 10, marginBottom: 12 }}>
        <select
          className="select"
          value={forKind}
          onChange={(e) => setForKind(e.target.value as For)}
          aria-label="Whose questions"
        >
          <option value="intel">For the {cell}</option>
          <option value="">Every team's questions</option>
        </select>
        <select
          className="select"
          value={status}
          onChange={(e) => setStatus(e.target.value as Status)}
          aria-label="Status"
        >
          <option value="open">Open</option>
          <option value="answered">Answered</option>
          <option value="cant">Can't answer</option>
          <option value="">All</option>
        </select>
      </div>
      <QuestionList list={list} emptyTitle={emptyTitle(forKind, status, cell)} onChanged={refresh} />
    </div>
  );
}

function emptyTitle(forKind: For, status: Status, cell: string): string {
  if (!forKind) return "No questions";
  return `No ${status === "open" ? "open " : ""}questions for the ${cell}`;
}

/** Questions grouped by team name, in the order the API lists them; the questions the cell asked several teams
 * at once grouped by their batch instead, so their answers read together. */
function byTeam(questions: Question[]): Map<string, Question[]> {
  const groups = new Map<string, Question[]>();
  for (const q of questions) {
    const k = q.batch_id ? `batch:${q.batch_id}` : q.workspace?.name || "";
    groups.set(k, [...(groups.get(k) ?? []), q]);
  }
  return groups;
}

/** A group's heading: the team's name, or for a batch how many teams were asked (all of them, whether the list
 * shows each one or not). */
function groupTitle(key: string, questions: Question[]): string {
  if (!key.startsWith("batch:")) return key;
  return `Asked of ${plural(questions[0]?.batch_size ?? questions.length, "team")}`;
}

interface QuestionListProps {
  list: UseQueryResult<Question[]>;
  emptyTitle: string;
  onChanged: () => void;
}

function QuestionList({ list, emptyTitle: empty, onChanged }: QuestionListProps): ReactElement {
  const nav = useNavigate();
  const requirement = useRequirementNames(ik.requirements);
  if (queryFailed(list))
    return <LoadError error={list.error} onRetry={() => list.refetch()} title="Could not load the questions" />;
  if (list.isLoading) return <Loading />;
  if (!list.data?.length) return <Empty title={empty} />;
  return (
    <>
      {[...byTeam(list.data)].map(([key, questions]) => (
        <section key={key} className="stack" style={{ marginBottom: 18 }}>
          <div className="section-title">{groupTitle(key, questions)}</div>
          {questions.map((q) => (
            <QuestionCard
              key={q.id}
              q={q}
              teamName={q.workspace?.name || ""}
              onAnchor={q.anchor.kind === "investigation" ? () => nav(`/b/${q.anchor.id}`) : undefined}
              onChanged={onChanged}
              requirement={requirement(q.requirement_id)}
            />
          ))}
        </section>
      ))}
    </>
  );
}
