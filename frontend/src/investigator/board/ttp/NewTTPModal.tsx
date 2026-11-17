// "Report as TTP": create a TTP report from the selected events and cards.
import { useState, type ReactElement } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, qs } from "@shared/api";
import { TechniqueLabel } from "@shared/ttp/TechniqueLabel";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { toast, toastError } from "@shared/toast";
import { plural, tacticLabel } from "@shared/format";
import type { Technique, TTPReport } from "@shared/types";
import { useBoardCtx } from "../ctx";
import { TechniqueSearch, type TechniqueHint } from "../forms/TechniqueSearch";

interface CreateOptions {
  /** With the picked technique (and tactic), or as an empty report. */
  withTechnique: boolean;
}

/** Rule-based technique hints for the selected events and cards (none for an empty selection). */
function useTechniqueHints(invId: string, eventIds: string[], cardIds: string[]): UseQueryResult<TechniqueHint[]> {
  return useQuery({
    queryKey: ["technique-hints", invId, eventIds.join(","), cardIds.join(",")],
    queryFn: () =>
      api.get<TechniqueHint[]>(
        `/investigations/${invId}/technique-hints${qs({ event_ids: eventIds.join(","), card_ids: cardIds.join(",") })}`,
      ),
    enabled: eventIds.length + cardIds.length > 0,
  });
}

/** "2 events and 1 card", or "" for an empty selection. */
function selectionText(eventIds: string[], cardIds: string[]): string {
  return [eventIds.length && plural(eventIds.length, "event"), cardIds.length && plural(cardIds.length, "card")]
    .filter(Boolean)
    .join(" and ");
}

interface FooterProps {
  what: string;
  picked: Technique | null;
  busy: boolean;
  ready: boolean;
  onCreate: (o: CreateOptions) => void;
}

function NewTTPFooter({ what, picked, busy, ready, onCreate }: FooterProps): ReactElement {
  return (
    <>
      <span className="grow muted small">
        {what
          ? `From ${what}. Systems, time range, evidence, and the observables it can place fill in from the selection.`
          : "Nothing selected: you start from an empty report."}
      </span>
      <Button
        onClick={() => onCreate({ withTechnique: false })}
        disabled={busy || !!picked}
        title={picked ? `${picked.attack_id} is picked: clear it to start without a technique` : undefined}
      >
        Without a technique
      </Button>
      <Button
        variant="primary"
        busy={busy}
        disabled={!ready}
        onClick={() => onCreate({ withTechnique: true })}
        kbd="Ctrl↵"
      >
        Create {picked ? picked.attack_id : "report"}
      </Button>
    </>
  );
}

/** The picked technique, with a way to clear it. */
function PickedTechnique({ picked, onClear }: { picked: Technique; onClear: () => void }): ReactElement {
  return (
    <div className="callout small">
      <TechniqueLabel attackId={picked.attack_id} name={picked.name} />
      {picked.gloss && <span className="muted"> · {picked.gloss}</span>}
      <button type="button" className="linklike small" style={{ marginLeft: 8 }} onClick={onClear}>
        Clear
      </button>
    </div>
  );
}

function TacticField({
  tactics,
  tactic,
  onChange,
}: {
  tactics: string[];
  tactic: string;
  onChange: (t: string) => void;
}): ReactElement {
  return (
    <Field label="Tactic" hint="This technique serves more than one tactic; which one is it here?">
      <select className="select" value={tactic} onChange={(e) => onChange(e.target.value)}>
        <option value="">Pick…</option>
        {tactics.map((x) => (
          <option key={x} value={x}>
            {tacticLabel(x)}
          </option>
        ))}
      </select>
    </Field>
  );
}

export interface NewTTPModalProps {
  eventIds: string[];
  cardIds: string[];
  onClose: () => void;
  onCreated: (id: string) => void;
}

/** Create a TTP report from the selection; the server fills systems, time range, evidence, and
 * the observables it can place from the template. */
export function NewTTPModal({ eventIds, cardIds, onClose, onCreated }: NewTTPModalProps): ReactElement {
  const b = useBoardCtx();
  const [picked, setPicked] = useState<Technique | null>(null);
  const [tactic, setTactic] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const hints = useTechniqueHints(b.invId, eventIds, cardIds);
  const tactics = picked?.tactics ?? [];
  const create = async ({ withTechnique }: CreateOptions): Promise<void> => {
    setBusy(true);
    try {
      const t = await api.post<TTPReport>(`/investigations/${b.invId}/ttp-reports`, {
        attack_id: withTechnique ? picked?.attack_id : null,
        tactic: withTechnique && tactics.length > 1 ? tactic || null : null,
        title: title.trim() || null,
        event_ids: eventIds,
        card_ids: cardIds,
      });
      const c = t.completeness;
      toast(`${t.key} created: ${c.required_met}/${c.required_total} required items filled`);
      void b.changed();
      onCreated(t.id);
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const ready = !!picked && !(tactics.length > 1 && !tactic);
  const footer = (
    <NewTTPFooter
      what={selectionText(eventIds, cardIds)}
      picked={picked}
      busy={busy}
      ready={ready}
      onCreate={(o) => void create(o)}
    />
  );
  return (
    <Modal title="Report as TTP" onClose={onClose} wide footer={footer}>
      <div
        className="col"
        style={{ gap: 10 }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !ready || busy) return;
          e.preventDefault();
          void create({ withTechnique: true });
        }}
      >
        <TechniqueSearch
          autoFocus
          hints={hints.data}
          hintsQuery={eventIds.length + cardIds.length > 0 ? hints : undefined}
          selected={picked?.attack_id}
          onPick={(x) => {
            setPicked(x);
            setTactic(x.tactics.length === 1 ? (x.tactics[0] ?? "") : "");
          }}
        />
        {picked && (
          <PickedTechnique
            picked={picked}
            onClear={() => {
              setPicked(null);
              setTactic("");
            }}
          />
        )}
        <div className="form-grid">
          {tactics.length > 1 && <TacticField tactics={tactics} tactic={tactic} onChange={setTactic} />}
          <Field label="Title (optional)">
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Filled from the technique and target when empty"
            />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
