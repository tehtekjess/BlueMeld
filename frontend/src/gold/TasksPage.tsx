import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ListTodo } from "lucide-react";
import { useMe } from "@shared/auth";
import type { ActionRequest } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import { OutcomeDialog } from "./OutcomeDialog";
import { TaskCard, type TaskOutcomeKind } from "./TaskCard";
import { useTasks } from "./data";

type Tab = "todo" | "done";

/** The executor's tasks: approved requests to carry out, and the ones already recorded (newest first). */
export function TasksPage(): ReactElement {
  const me = useMe();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("todo");
  // The page holds the open outcome dialog: a live refresh that moves the task out of To do (someone else in
  // the group recorded it) must not close the dialog under the user without a word.
  const [recording, setRecording] = useState<{ t: ActionRequest; kind: TaskOutcomeKind } | null>(null);
  const { data, isLoading, error, refetch } = useTasks();
  const todo = (data ?? []).filter((t) => t.status === "approved");
  const done = (data ?? [])
    .filter((t) => t.status !== "approved")
    .sort((a, b) => (b.executed_at || "").localeCompare(a.executed_at || ""));
  return (
    <div className="page gd-page">
      <div className="page-head">
        <div className="titles">
          <h1>Tasks</h1>
          <div className="sub">
            Approved action requests routed to{" "}
            {me.executor_groups.length ? me.executor_groups.join(", ") : "your groups"}. Record the outcome when done;
            the investigation gets a containment event automatically.
          </div>
        </div>
      </div>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "todo", label: "To do", count: todo.length },
          { value: "done", label: "Completed", count: done.length },
        ]}
      />
      {isLoading ? (
        <Loading />
      ) : (
        <TaskList
          rows={tab === "todo" ? todo : done}
          tab={tab}
          error={data ? null : error}
          onRetry={() => refetch()}
          onRecord={(t, kind) => setRecording({ t, kind })}
        />
      )}
      {recording && (
        <OutcomeDialog
          t={(data ?? []).find((x) => x.id === recording.t.id) ?? recording.t}
          kind={recording.kind}
          onClose={() => setRecording(null)}
          onDone={() => void qc.invalidateQueries({ queryKey: ["gold"] })}
        />
      )}
    </div>
  );
}

/** The loaded list: a load error (only when nothing loaded), an empty state, or the task cards. */
function TaskList({
  rows,
  tab,
  error,
  onRetry,
  onRecord,
}: {
  rows: ActionRequest[];
  tab: Tab;
  error: Error | null;
  onRetry: () => void;
  onRecord: (t: ActionRequest, kind: TaskOutcomeKind) => void;
}): ReactElement {
  if (error) return <LoadError error={error} title="Could not load your tasks" onRetry={onRetry} />;
  if (rows.length === 0) {
    const todo = tab === "todo";
    return (
      <Empty icon={<ListTodo size={28} />} title={todo ? "No tasks waiting" : "Nothing completed yet"}>
        {todo ? "Approved requests for your groups appear here immediately." : undefined}
      </Empty>
    );
  }
  return (
    <ul className="gd-tasks">
      {rows.map((t) => (
        <li key={t.id}>
          <TaskCard t={t} onRecord={(kind) => onRecord(t, kind)} />
        </li>
      ))}
    </ul>
  );
}
