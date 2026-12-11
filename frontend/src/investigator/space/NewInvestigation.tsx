import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { QuestionSelect } from "@shared/plan/QuestionSelect";
import { useQuestionChoice } from "@shared/plan/useQuestionChoice";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { qk } from "../data";
import { DeconflictMatches } from "./newinvestigation/DeconflictMatches";
import { NewInvestigationFields } from "./newinvestigation/NewInvestigationFields";
import {
  useCreateInvestigation,
  workedRow,
  type InvestigationDraft,
  type NewInvestigationPreset,
} from "./newinvestigation/useCreateInvestigation";
import { useDeconflict, type DeconflictDraft } from "./newinvestigation/useDeconflict";

type Origin = DeconflictDraft["origin"];

/** The most characters a board's title holds. */
const TITLE_MAX_CHARS = 300;

/** What is said of the question it serves when it is started from one of that question's technical questions. */
const WORKS_ROW = "It will work the technical question it is started from.";

/** The fields' first values: the preset's, else empty, from an observation. */
function firstValues(preset: NewInvestigationPreset = {}): Omit<InvestigationDraft, "wsId"> {
  return {
    title: preset.title?.slice(0, TITLE_MAX_CHARS) ?? "",
    origin: preset.origin ?? "observation",
    note: preset.first_note ?? "",
    hypothesis: preset.hypothesis ?? "",
    planQuestionId: preset.plan_question_id ?? "",
  };
}

/**
 * The "New investigation" dialog: a title, where it started (an observation or a hypothesis), pasted
 * text and the question on the team's plan that it serves, with existing boards that look like the
 * same work offered to join or link instead.
 */
export function NewInvestigation({
  wsId,
  onClose,
  preset,
}: {
  wsId: string;
  onClose: () => void;
  preset?: NewInvestigationPreset;
}): ReactElement {
  const labels = useLabels();
  const [first] = useState(() => firstValues(preset));
  const [title, setTitle] = useState(first.title);
  const [origin, setOrigin] = useState<Origin>(first.origin);
  const [note, setNote] = useState(first.note);
  const [hypothesis, setHypothesis] = useState(first.hypothesis);
  const question = useQuestionChoice(qk.plan(wsId), wsId, first.planQuestionId);
  const draft: InvestigationDraft = { wsId, title, note, hypothesis, origin, planQuestionId: question.chosen };
  const { matches, checking } = useDeconflict(draft);
  const { busy, create, join } = useCreateInvestigation(draft, { preset, onClose });
  const shownMatches = matches?.length ? matches : null;
  const canCreate = !!title.trim();
  return (
    <Modal
      title={`New ${labels.investigation.toLowerCase() || "investigation"}`}
      onClose={onClose}
      wide={!!shownMatches}
      footer={
        <CreateFooter
          busy={busy}
          canCreate={canCreate}
          anyway={!!shownMatches}
          onCancel={onClose}
          onCreate={() => create()}
        />
      }
    >
      <div className={shownMatches ? "new-inv-grid" : ""}>
        <div className="col new-inv-fields">
          <NewInvestigationFields
            origin={origin}
            setOrigin={setOrigin}
            title={title}
            setTitle={setTitle}
            hypothesis={hypothesis}
            setHypothesis={setHypothesis}
            note={note}
            setNote={setNote}
            onSubmit={() => {
              void create();
            }}
          />
          <QuestionSelect choice={question} hint={workedRow(draft, preset) && WORKS_ROW} />
        </div>
        {shownMatches && (
          <DeconflictMatches
            matches={shownMatches}
            checking={checking}
            canCreate={canCreate}
            onJoin={join}
            onCreateLinked={(inv) => create(inv)}
          />
        )}
      </div>
    </Modal>
  );
}

/** The dialog's footer: a note that only the title is needed, Cancel, and Create (or Create anyway). */
function CreateFooter({
  busy,
  canCreate,
  anyway,
  onCancel,
  onCreate,
}: {
  busy: boolean;
  canCreate: boolean;
  /** Existing work looks similar. */
  anyway: boolean;
  onCancel: () => void;
  onCreate: () => void;
}): ReactElement {
  return (
    <>
      <span className="muted small grow">Only the title is required. Everything else can land on the board later.</span>
      <Button onClick={onCancel}>Cancel</Button>
      <Button variant="primary" busy={busy} disabled={!canCreate} onClick={onCreate}>
        {anyway ? "Create anyway" : "Create"}
      </Button>
    </>
  );
}
