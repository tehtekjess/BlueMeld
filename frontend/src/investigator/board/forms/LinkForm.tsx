// Link another investigation (related, or the same campaign).
import { useState, type ReactElement } from "react";
import { Search } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { QueryView } from "@shared/ui/QueryView";
import { Seg } from "@shared/ui/Seg";
import { toastError } from "@shared/toast";
import type { Investigation } from "@shared/types";
import { useInvestigations } from "../../data";

/** The most investigations listed under the search box. */
const MAX_LISTED = 50;

const RELATIONS = [
  { value: "related", label: "Related" },
  { value: "same_campaign", label: "Same campaign" },
];

/** The workspace's other live boards matching the search: by title, or by number ("#12" or "12"). */
function linkable(list: Investigation[], invId: string, q: string): Investigation[] {
  return list.filter(
    (i) =>
      i.id !== invId &&
      i.raw_status !== "merged" &&
      (!q || i.title.toLowerCase().includes(q.toLowerCase()) || String(i.number) === q.replace("#", "")),
  );
}

export interface LinkFormProps {
  invId: string;
  wsId: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Pick a board to link: its list loads first, or says why it couldn't, with Try again. */
export function LinkForm({ invId, wsId, onClose, onSaved }: LinkFormProps): ReactElement {
  const list = useInvestigations(wsId);
  const labels = useLabels();
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<Investigation | null>(null);
  const [rel, setRel] = useState("related");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const link = async (): Promise<void> => {
    if (!target) return;
    setBusy(true);
    try {
      await api.post(`/investigations/${invId}/links`, { to_id: target.id, relation: rel, note });
      onSaved();
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Link another investigation"
      onClose={onClose}
      footer={
        <>
          <span className="grow muted small">To fold one board into another, use Consolidate.</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!target} onClick={link}>
            Link
          </Button>
        </>
      }
    >
      <Seg value={rel} onChange={setRel} options={RELATIONS} />
      <div className="search-box">
        <Search size={14} />
        <input
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by title or #"
          autoFocus
        />
      </div>
      <QueryView query={list} errorTitle={`Could not load the ${labels.investigations.toLowerCase()}`}>
        {(boards) => (
          <div className="tech-list">
            {linkable(boards, invId, q)
              .slice(0, MAX_LISTED)
              .map((i) => (
                <button
                  key={i.id}
                  className={`tech-item${target?.id === i.id ? " sel" : ""}`}
                  onClick={() => setTarget(i)}
                >
                  <span className="mono">#{i.number}</span>
                  <span className="grow">{i.title}</span>
                  <span className="faint tiny">{i.status.label}</span>
                </button>
              ))}
          </div>
        )}
      </QueryView>
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why (optional)" />
    </Modal>
  );
}
