// Summary tab: the investigation's own writing (summary, management summary, assessment),
// hypotheses, the questions on the plan it serves, checks, links, action requests and remediations, and questions to
// Gold.
import type { ReactElement } from "react";
import { Wand2 } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Section } from "@shared/ui/Section";
import { Term } from "@shared/ui/Term";
import { useLatestChoice } from "@shared/ui/useLatestSave";
import { useSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import type { ActionRequest } from "@shared/types";
import { ConfidenceSeg } from "../common/ConfidenceSeg";
import { canEdit, useBoardCtx } from "../ctx";
import type { ActionPreset } from "../modals/ActionForm";
import { ActionsSection } from "./ActionsSection";
import { ChecksSection, type CardsQuery } from "./ChecksSection";
import { GoldSection } from "./GoldSection";
import { HypothesisSection } from "./HypothesisSection";
import { LinksSection } from "./LinksSection";
import { PlanSection } from "./PlanSection";
import { patchInvestigation, SummaryField } from "./SummaryField";

/** The assessment's confidence: a control for the team (picking the current level clears it), a
 * badge for readers. */
function AssessmentConfidence(): ReactElement | null {
  const b = useBoardCtx();
  const current = b.board.investigation.assessment_confidence;
  if (canEdit(b)) return <ConfidenceChoice />;
  return current ? <span className="badge badge-accent">{current} confidence</span> : null;
}

/** The team's control: a pick shows at once and saves one at a time, the last pick winning. */
function ConfidenceChoice(): ReactElement {
  const b = useBoardCtx();
  const confidence = useLatestChoice<string | null>(b.board.investigation.assessment_confidence, (v) =>
    patchInvestigation(b, { assessment_confidence: v }),
  );
  // picking the level shown clears it
  return (
    <Field label="Confidence" hint="How sure the team is of this assessment.">
      <ConfidenceSeg value={confidence.value} onChange={(v) => confidence.choose(v === confidence.value ? null : v)} />
    </Field>
  );
}

/** "Rewrite for management": the coach drafts a plain-language version (as a card). Once per click:
 * the button is busy until the coach has the request. */
function RewriteButton(): ReactElement {
  const b = useBoardCtx();
  const rewrite = useSubmit(async () => {
    await api.post(`/investigations/${b.invId}/coach/rewrite`, { target: "management_summary" });
    toast("The coach is drafting a plain-language version; it will appear as a card");
  });
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={<Wand2 size={13} />}
      busy={rewrite.busy}
      onClick={() => void rewrite.submit()}
      title="The coach drafts a plain-language version from your summary and assessment"
    >
      Rewrite for management
    </Button>
  );
}

export interface SummaryTabProps {
  onHypothesis: () => void;
  onLink: () => void;
  onAction: (p?: ActionPreset) => void;
  onResubmit: (ar: ActionRequest) => void;
  onGold: () => void;
  /** Log a check. */
  onCheck: () => void;
  /** The board's cards, which the checks are read from. */
  cards: CardsQuery;
}

export function SummaryTab(props: SummaryTabProps): ReactElement {
  const { onHypothesis, onLink, onAction, onResubmit, onGold, onCheck, cards } = props;
  const b = useBoardCtx();
  const inv = b.board.investigation;
  const coachOn = b.board.coach.enabled && !b.board.coach.paused && canEdit(b);
  const management = b.labels.management || "Management";
  return (
    <div className="pane-body">
      <Section title={<Term id="technical_summary">Technical summary</Term>}>
        <div className="muted small">For the team, Intel and the coach. Hosts and indicators are fine here.</div>
        <SummaryField
          value={inv.summary}
          field="summary"
          placeholder="Two to five sentences: what was observed, on what, when, and what it appears to be."
        />
      </Section>
      <Section
        title={<Term id="management_summary">{`Summary for ${management}`}</Term>}
        actions={coachOn && <RewriteButton />}
      >
        <div className="muted small">
          {management} sees this on the live board. Plain language, no indicator values.
          {coachOn && " Rewrite for management drafts it from the technical summary."}
        </div>
        <SummaryField
          value={inv.management_summary}
          field="management_summary"
          placeholder="Impact, scope, current status, next steps, in plain language. No indicator values."
        />
      </Section>
      <Section title={<Term id="assessment">Assessment</Term>}>
        <AssessmentConfidence />
        <SummaryField
          value={inv.assessment}
          field="assessment"
          placeholder="What the adversary is doing and why you believe it; what would change your mind."
        />
      </Section>
      <HypothesisSection onHypothesis={onHypothesis} />
      <PlanSection />
      <ChecksSection cards={cards} onCheck={onCheck} />
      <LinksSection onLink={onLink} />
      <ActionsSection onAction={onAction} onResubmit={onResubmit} />
      {(b.perms.team || b.perms.intel) && <GoldSection onGold={onGold} />}
    </div>
  );
}
