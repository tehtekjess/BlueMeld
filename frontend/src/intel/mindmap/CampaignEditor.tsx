import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import type { Campaign } from "@shared/types";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { useActors } from "../common/hooks";
import { ik } from "../keys";
import type { MindMapGroup } from "./model";

/** A campaign's confidence, as the team's chart offers it. */
const CONFIDENCES = ["suspected", "likely", "confirmed"] as const;

/** The campaign as the form edits it. */
interface CampaignDraft {
  name: string;
  confidence: string;
  actor: string;
  status: "open" | "closed";
  theory: string;
}

/** A group not yet named: a blank campaign. */
const NEW_CAMPAIGN: Readonly<CampaignDraft> = {
  name: "",
  confidence: "suspected",
  actor: "",
  status: "open",
  theory: "",
};

function draftOf(c: Campaign | null): CampaignDraft {
  if (!c) return { ...NEW_CAMPAIGN };
  return {
    name: c.name,
    confidence: c.confidence,
    actor: c.threat_actor_id ?? "",
    status: c.status,
    theory: c.theory_mode === "own" ? c.theory_text : "",
  };
}

interface CampaignEditorProps {
  wsId: string;
  group: MindMapGroup;
}

/** The Intel cell names a team's connected group as a campaign, or edits or forgets the one the team (or the cell)
 * named, theory included; the team sees on its mind map who did (SPEC 4.8). */
export function CampaignEditor({ wsId, group }: CampaignEditorProps): ReactElement {
  const [editing, setEditing] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const qc = useQueryClient();
  const refresh = (): void => void qc.invalidateQueries({ queryKey: ik.teamChart(wsId) });
  const c = group.campaign;
  if (editing)
    return (
      <CampaignForm
        wsId={wsId}
        group={group}
        onDone={() => {
          setEditing(false);
          refresh();
        }}
        onCancel={() => setEditing(false)}
      />
    );
  return (
    <div className="row-wrap" style={{ gap: 8 }}>
      <Button size="sm" onClick={() => setEditing(true)}>
        {c ? "Edit the campaign" : "Name it as a campaign"}
      </Button>
      {c && (
        <Button size="sm" variant="ghost" onClick={() => setForgetting(true)}>
          Forget the name…
        </Button>
      )}
      {c && forgetting && (
        <Confirm
          title={`Forget "${c.name}"?`}
          body="The boards stay connected on the team's mind map as an unnamed group. The theory and the campaign's questions are removed."
          confirmLabel="Forget it"
          danger
          onConfirm={async () => {
            try {
              await api.del(`/campaigns/${c.id}`);
              toast("Campaign forgotten");
              refresh();
            } catch (e) {
              toastError(e);
            }
          }}
          onClose={() => setForgetting(false)}
        />
      )}
    </div>
  );
}

interface CampaignFormProps extends CampaignEditorProps {
  onDone: () => void;
  onCancel: () => void;
}

/** Name, confidence, suspected actor, state (for one already named) and the theory, saved together. */
function CampaignForm({ wsId, group, onDone, onCancel }: CampaignFormProps): ReactElement {
  const labels = useLabels();
  const actors = useActors();
  const c = group.campaign;
  const [d, setD] = useState<CampaignDraft>(() => draftOf(c));
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<CampaignDraft>): void => setD({ ...d, ...patch });
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await saveCampaign(wsId, group, d);
      toast(c ? "Campaign saved" : "Campaign named");
      onDone();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack mm-campaign-form">
      <div className="field">
        <label htmlFor={`cn-${group.id}`}>Campaign name</label>
        <input
          id={`cn-${group.id}`}
          className="input"
          value={d.name}
          maxLength={200}
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>
      <div className="row-wrap" style={{ gap: 10 }}>
        <select
          className="select"
          aria-label="Confidence"
          value={d.confidence}
          onChange={(e) => set({ confidence: e.target.value })}
        >
          {CONFIDENCES.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        <select
          className="select"
          aria-label="Suspected actor"
          value={d.actor}
          onChange={(e) => set({ actor: e.target.value })}
        >
          <option value="">No suspected actor</option>
          {(actors.data ?? [])
            // curated actors, the team's own proposals, and the actor the campaign already names
            .filter((a) => a.curation === "curated" || a.proposed_workspace_id === wsId || a.id === d.actor)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
        {c && (
          <select
            className="select"
            aria-label="State"
            value={d.status}
            onChange={(e) => set({ status: e.target.value as CampaignDraft["status"] })}
          >
            <option value="open">open</option>
            <option value="closed">closed</option>
          </select>
        )}
      </div>
      <div className="field">
        <label htmlFor={`ct-${group.id}`}>Theory (optional): what you think is happening</label>
        <AutoTextarea
          id={`ct-${group.id}`}
          minRows={3}
          value={d.theory}
          onChange={(e) => set({ theory: e.target.value })}
        />
      </div>
      <p className="muted small">
        The team sees on its mind map that the {labels.intel_cell || "Intel cell"} named it, or wrote the theory.
      </p>
      <div className="row-wrap" style={{ gap: 8 }}>
        <Button variant="primary" busy={busy} disabled={!d.name.trim()} onClick={save}>
          {c ? "Save" : "Name the campaign"}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Name the group as a campaign, or change the named one: only the fields that changed, the theory as the cell's own. */
async function saveCampaign(wsId: string, group: MindMapGroup, d: CampaignDraft): Promise<void> {
  const c = group.campaign;
  if (!c) {
    // one request, theory and all: a retry after a failure never names the group twice
    await api.post<Campaign>(`/workspaces/${wsId}/campaigns`, {
      name: d.name.trim(),
      board_ids: group.boards.map((b) => b.board.id),
      confidence: d.confidence,
      threat_actor_id: d.actor || null,
      theory_text: d.theory.trim(),
    });
    return;
  }
  const patch = changes(draftOf(c), d);
  if (Object.keys(patch).length) await api.patch(`/campaigns/${c.id}`, patch);
}

/** The PATCH body: each field the form changed, a cleared actor as null, and the theory only when it was written. */
function changes(was: CampaignDraft, d: CampaignDraft): Record<string, unknown> {
  const now = { name: d.name.trim(), confidence: d.confidence, threat_actor_id: d.actor || null, status: d.status };
  const before = { name: was.name, confidence: was.confidence, threat_actor_id: was.actor || null, status: was.status };
  const patch: Record<string, unknown> = Object.fromEntries(
    Object.entries(now).filter(([k, v]) => v !== before[k as keyof typeof before]),
  );
  const theory = d.theory.trim();
  if (theory && theory !== was.theory.trim()) patch.theory_text = theory;
  if (!theory && was.theory.trim()) patch.theory_mode = "ai"; // emptied: back to the assistant's draft
  return patch;
}
