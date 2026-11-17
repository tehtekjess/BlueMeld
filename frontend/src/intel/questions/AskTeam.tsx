import { useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, qs } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { RequirementSelect } from "@shared/requirements/RequirementSelect";
import { QueryState } from "@shared/ui/QueryState";
import { Seg } from "@shared/ui/Seg";
import type { Investigation, QuestionPeople } from "@shared/types";
import { useWorkspaces } from "../common/hooks";
import { ik } from "../keys";

/** "Everyone on the team", or a person's id. */
const WHOLE_TEAM = "team";

type AskMode = "board" | "teams";

/** Ask a question: one team about one of its open boards, or several teams (or all of them) in general. `onDone`
 * says which was asked. */
export function AskTeam({ onDone }: { onDone: (asked: AskMode) => void }): ReactElement {
  const [mode, setMode] = useState<AskMode>("board");
  return (
    <div className="panel panel-pad stack" style={{ marginBottom: 16 }}>
      <Seg<AskMode>
        value={mode}
        onChange={setMode}
        options={[
          { value: "board", label: "One team, about a board" },
          { value: "teams", label: "Several teams, or all" },
        ]}
      />
      {mode === "board" ? (
        <AskAboutBoard onDone={() => onDone("board")} />
      ) : (
        <AskTeams onDone={() => onDone("teams")} />
      )}
    </div>
  );
}

/** Ask several teams, or all of them, the same question about themselves: one question each, answered by each team,
 * seen together here (SPEC 2.14). */
function AskTeams({ onDone }: { onDone: () => void }): ReactElement {
  const labels = useLabels();
  const { list } = useWorkspaces();
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [requirement, setRequirement] = useState("");
  const [busy, setBusy] = useState(false);
  const teams = (labels.workspaces || "teams").toLowerCase();
  const team = (labels.workspace || "team").toLowerCase();
  const many = (n: number): string => `${n} ${n === 1 ? team : teams}`;
  const send = async (): Promise<void> => {
    setBusy(true);
    try {
      const asked = await api.post<unknown[]>("/intel/questions", {
        text: text.trim(),
        workspace_ids: all ? [] : picked,
        all_teams: all,
        requirement_id: requirement || null,
      });
      toast(`Question sent to ${many(asked.length)}`);
      onDone();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id: string, on: boolean): void =>
    setPicked((ids) => (on ? [...ids, id] : ids.filter((x) => x !== id)));
  return (
    <>
      <fieldset className="authority-fields">
        <legend>Which {teams}</legend>
        <label className="check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All {teams}
        </label>
        {!all &&
          list.map((w) => (
            <label key={w.id} className="check">
              <input type="checkbox" checked={picked.includes(w.id)} onChange={(e) => toggle(w.id, e.target.checked)} />{" "}
              {w.name}
            </label>
          ))}
      </fieldset>
      <AutoTextarea
        minRows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What should each team find out? Each answers for itself."
        aria-label="Question for the teams"
      />
      <RequirementSelect listKey={ik.requirements} value={requirement} onChange={setRequirement} />
      <div>
        <Button variant="primary" busy={busy} disabled={!text.trim() || (!all && !picked.length)} onClick={send}>
          Ask {all ? `all ${teams}` : many(picked.length)}
        </Button>
      </div>
    </>
  );
}

/** Ask a team a question about one of its open boards, for the whole team or one person. */
function AskAboutBoard({ onDone }: { onDone: () => void }): ReactElement {
  const [ws, setWs] = useState("");
  const [board, setBoard] = useState("");
  const [to, setTo] = useState(WHOLE_TEAM);
  const [text, setText] = useState("");
  const [requirement, setRequirement] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!ws || !board || !text.trim()) {
      toast("Pick a team and a board, and write the question", { error: true });
      return;
    }
    setBusy(true);
    try {
      await api.post(`/workspaces/${ws}/questions`, {
        anchor_kind: "investigation",
        anchor_id: board,
        text: text.trim(),
        for_kind: to === WHOLE_TEAM ? "team" : "user",
        for_user_id: to === WHOLE_TEAM ? null : to,
        requirement_id: requirement || null,
      });
      toast("Question sent to the team");
      onDone();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const pickTeam = (id: string) => {
    setWs(id);
    setBoard("");
    setTo(WHOLE_TEAM);
  };
  return (
    <>
      <div className="row-wrap" style={{ gap: 10 }}>
        <TeamSelect value={ws} onChange={pickTeam} />
        <BoardSelect ws={ws} value={board} onChange={setBoard} />
        <RecipientSelect ws={ws} value={to} onChange={setTo} />
      </div>
      <AutoTextarea
        minRows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What should the team find out?"
        aria-label="Question"
      />
      <RequirementSelect listKey={ik.requirements} value={requirement} onChange={setRequirement} />
      <div>
        <Button variant="primary" busy={busy} onClick={send}>
          Send the question
        </Button>
      </div>
    </>
  );
}

interface TeamSelectProps {
  value: string;
  onChange: (ws: string) => void;
}

/** The organization's teams; their load error, with Try again, in its place when they fail. */
function TeamSelect({ value, onChange }: TeamSelectProps): ReactElement {
  const labels = useLabels();
  const { list, query } = useWorkspaces();
  if (query.isError && query.data === undefined)
    return <QueryState query={query} errorTitle={`Could not load the ${labels.workspaces.toLowerCase() || "teams"}`} />;
  return (
    <select
      className="select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={labels.workspace || "Team"}
    >
      <option value="">Choose a {(labels.workspace || "team").toLowerCase()}…</option>
      {list.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
    </select>
  );
}

/** A select for something of the chosen team (`ws`; none yet when empty). */
interface TeamPartSelectProps {
  ws: string;
  value: string;
  onChange: (id: string) => void;
}

/** The team's open boards (disabled until a team is chosen); their load error, with Try again, in its place
 * when they fail. */
function BoardSelect({ ws, value, onChange }: TeamPartSelectProps): ReactElement {
  const boards = useQuery({
    queryKey: ik.askableInvestigations(ws),
    queryFn: () => api.get<Investigation[]>(`/intel/investigations${qs({ workspace_id: ws, status: "open" })}`),
    enabled: !!ws,
  });
  if (boards.isError && boards.data === undefined)
    return <QueryState query={boards} errorTitle="Could not load the team's open boards" />;
  return (
    <select
      className="select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={!ws}
      aria-label="Board"
      style={{ minWidth: 260 }}
    >
      <option value="">About which board…</option>
      {(boards.data ?? []).map((b) => (
        <option key={b.id} value={b.id}>
          #{b.number} {b.title}
        </option>
      ))}
    </select>
  );
}

/** The whole team, or one of its people (disabled until a team is chosen); their load error, with Try
 * again, in its place when they fail. */
function RecipientSelect({ ws, value, onChange }: TeamPartSelectProps): ReactElement {
  const people = useQuery({
    queryKey: ik.questionPeople(ws),
    queryFn: () => api.get<QuestionPeople>(`/workspaces/${ws}/questions/people`),
    enabled: !!ws,
  });
  if (people.isError && people.data === undefined)
    return <QueryState query={people} errorTitle="Could not load the team's people" />;
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)} disabled={!ws} aria-label="For">
      <option value={WHOLE_TEAM}>Everyone on the team</option>
      {(people.data?.people ?? [])
        .filter((p) => p.cell === "team")
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
    </select>
  );
}
