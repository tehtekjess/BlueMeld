import type { ReactElement } from "react";
import { PenLine, Sparkles } from "lucide-react";
import { fmtTime, plural } from "@shared/format";
import type { Campaign } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Seg } from "@shared/ui/Seg";
import { useLatestChoice } from "@shared/ui/useLatestSave";
import { useExclusiveSubmit, useSubmit } from "@shared/ui/useSubmit";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";
import { redraftTheory, type PatchCampaign } from "./campaignApi";
import { useTheoryDraft, type TheoryDraft, type TheorySaveState } from "./useTheoryDraft";

interface TheoryProps {
  ctx: ChartCtx;
  g: VGroup;
  c: Campaign;
  patch: PatchCampaign;
}

const SAVE_NOTE: Readonly<Record<TheorySaveState, string>> = {
  idle: "",
  saving: " · saving…",
  saved: " · saved",
  failed: " · not saved",
};

/** The switch between the theory's two sources. */
const SOURCES: { value: Campaign["theory_mode"]; label: string }[] = [
  { value: "ai", label: "Drafted from the boards" },
  { value: "own", label: "Our theory" },
];

/**
 * "What we think is happening", from one of two sources: a draft from the boards (the assistant's, or
 * an outline when the organization allows no model) or our theory, which the team writes and which
 * saves as it is typed. Key it by the campaign's id.
 */
export function CampaignTheory({ ctx, g, c, patch }: TheoryProps): ReactElement {
  const draft = useTheoryDraft(c);
  // one mode change at a time, the last choice winning (patch shows its own errors)
  const mode = useLatestChoice<Campaign["theory_mode"]>(c.theory_mode, (v) => patch({ theory_mode: v }));
  return (
    <div className="lc-sec">
      <h3>
        What we think is happening
        <span className="spacer" />
        {!ctx.readOnly && <Seg<Campaign["theory_mode"]> value={mode.value} onChange={mode.choose} options={SOURCES} />}
      </h3>
      {!ctx.readOnly && (
        <div className="tiny muted">
          A draft from the boards is a starting point; our theory is what the team stands behind.
        </div>
      )}
      <TheoryBody ctx={ctx} g={g} c={c} patch={patch} draft={draft} />
    </div>
  );
}

function TheoryBody({ ctx, g, c, patch, draft }: TheoryProps & { draft: TheoryDraft }): ReactElement | null {
  if (c.theory_mode === "own") return <OwnTheory readOnly={ctx.readOnly} draft={draft} />;
  if (c.draft.pending)
    return (
      <div className="small muted">
        <span className="spinner" style={{ width: 12, height: 12 }} /> The assistant is drafting the theory from the
        boards…
      </div>
    );
  if (c.draft.text) return <DraftedTheory ctx={ctx} g={g} c={c} patch={patch} />;
  if (ctx.readOnly) return null;
  return <DraftTheoryButton ctx={ctx} campaignId={c.id} />;
}

/** "Draft a theory from the boards": busy until the chart shows the draft pending, so a second click
 * queues no second job. */
function DraftTheoryButton({ ctx, campaignId }: { ctx: ChartCtx; campaignId: string }): ReactElement {
  const draft = useSubmit(() => redraftTheory(ctx, campaignId));
  return (
    <Button size="sm" icon={<Sparkles size={13} />} busy={draft.busy} onClick={() => void draft.submit()}>
      Draft a theory from the boards
    </Button>
  );
}

function OwnTheory({ readOnly, draft }: { readOnly: boolean; draft: TheoryDraft }): ReactElement {
  return (
    <>
      <AutoTextarea
        minRows={6}
        value={draft.text}
        onChange={(e) => draft.onText(e.target.value)}
        readOnly={readOnly}
        placeholder="What do you think is happening? Which boards support it, and what would prove it wrong?"
        aria-label="What we think is happening"
      />
      <div className="tiny muted">Our theory{SAVE_NOTE[draft.saved]}</div>
    </>
  );
}

/** Where the draft came from: "Drafted by the assistant from 3 boards · {time}", or an outline's. */
function draftCaption(d: Campaign["draft"]): string {
  const boards = plural(d.board_ids.length, "board");
  const at = fmtTime(d.at);
  if (d.source === "outline") return `An outline from ${boards} (this organization allows no AI model) · ${at}`;
  return `Drafted by the assistant from ${boards} · ${at}`;
}

function DraftedTheory({ ctx, g, c, patch }: TheoryProps): ReactElement {
  // one at a time, each busy until the chart has reloaded: a second click would queue another job
  const { running, run } = useExclusiveSubmit<"own" | "redraft">();
  const joined = g.data.board_ids.filter((id) => !c.draft.board_ids.includes(id));
  return (
    <>
      <div className="lc-theory draft">{c.draft.text}</div>
      <div className="tiny muted">{draftCaption(c.draft)}</div>
      {joined.length > 0 && (
        <div className="small" style={{ color: "var(--accent)" }}>
          #{joined.map((id) => ctx.boards.get(id)?.number).join(", #")} joined after this draft.
        </div>
      )}
      {!ctx.readOnly && (
        <div className="row" style={{ gap: 6 }}>
          <Button
            size="sm"
            icon={<PenLine size={13} />}
            busy={running === "own"}
            disabled={running !== null}
            onClick={() => void run("own", () => patch({ theory_mode: "own" }))}
          >
            Use as our theory
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Sparkles size={13} />}
            busy={running === "redraft"}
            disabled={running !== null}
            onClick={() => void run("redraft", () => redraftTheory(ctx, c.id))}
          >
            Redraft
          </Button>
        </div>
      )}
    </>
  );
}
