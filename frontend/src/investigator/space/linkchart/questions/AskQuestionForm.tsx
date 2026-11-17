import type { ReactElement } from "react";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { useLabels } from "@shared/auth";
import { useTeamRequirements } from "@shared/requirements/data";
import { RequirementSelect } from "@shared/requirements/RequirementSelect";
import { QueryState } from "@shared/ui/QueryState";
import { qk } from "../../../data";
import type { AnchorOption } from "./filtering";
import type { AskQuestionDraft } from "./useAskQuestion";

/** The requirement to file the question under, labelled, with what filing it shows {Management}; nothing while no
 * requirement is open or answered. */
function FiledUnder({ draft }: { draft: AskQuestionDraft }): ReactElement | null {
  const labels = useLabels();
  const requirements = useTeamRequirements(qk.requirements);
  if (!(requirements.data ?? []).some((r) => r.status !== "closed")) return null;
  return (
    <>
      <label className="small" style={{ fontWeight: 700 }} htmlFor="q-requirement">
        Requirement
      </label>
      <RequirementSelect
        id="q-requirement"
        listKey={qk.requirements}
        value={draft.requirement}
        onChange={draft.setRequirement}
      />
      <div className="tiny muted">
        Filed under a requirement, the question and where it stands show to {labels.management || "Management"}.
      </div>
    </>
  );
}

/** The "Ask a question" form: the question, what it is about, and whom it is for. */
export function AskQuestionForm({
  draft,
  anchors,
  teamName,
  cell,
}: {
  draft: AskQuestionDraft;
  anchors: readonly AnchorOption[];
  teamName: string;
  cell: string;
}): ReactElement {
  const nothingToAsk = !anchors.length;
  return (
    <div className="lc-form">
      <label className="small" style={{ fontWeight: 700 }} htmlFor="q-text">
        Question
      </label>
      <AutoTextarea
        id="q-text"
        minRows={2}
        value={draft.text}
        onChange={(e) => draft.setText(e.target.value)}
        placeholder="What do we need to find out?"
        autoFocus
      />
      <label className="small" style={{ fontWeight: 700 }} htmlFor="q-about">
        About
      </label>
      <select
        id="q-about"
        className="select"
        value={draft.about || anchors[0]?.[0] || ""}
        onChange={(e) => draft.setAbout(e.target.value)}
      >
        {anchors.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
      <label className="small" style={{ fontWeight: 700 }} htmlFor="q-to">
        For
      </label>
      <select id="q-to" className="select" value={draft.to} onChange={(e) => draft.setTo(e.target.value)}>
        <optgroup label="Everyone in">
          <option value="team">{teamName} (anyone on the team)</option>
          <option value="intel">The {cell} (anyone in the cell)</option>
        </optgroup>
        <optgroup label="One person">
          {draft.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.cell === "intel" ? cell : teamName})
            </option>
          ))}
        </optgroup>
      </select>
      <FiledUnder draft={draft} />
      <QueryState
        query={draft.peopleQuery}
        errorTitle="Could not load the people to ask"
        loadingLabel="Loading the people to ask…"
      />
      {nothingToAsk && (
        <div className="small muted" id="q-nothing">
          There is nothing on the chart to ask about yet. A question is about a board, an observable or a campaign; open
          a board first.
        </div>
      )}
      <Button
        variant="primary"
        busy={draft.busy}
        onClick={draft.ask}
        disabled={nothingToAsk}
        aria-describedby={nothingToAsk ? "q-nothing" : undefined}
        title={nothingToAsk ? "Nothing on the chart to ask about yet" : undefined}
      >
        Add question
      </Button>
    </div>
  );
}
