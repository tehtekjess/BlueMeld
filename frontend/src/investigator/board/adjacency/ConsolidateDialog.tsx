// Consolidate two boards into one.
import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { GitMerge } from "lucide-react";
import { api } from "@shared/api";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { Seg } from "@shared/ui/Seg";
import { toast, toastError } from "@shared/toast";
import { plural } from "@shared/format";
import { useBoardCtx, type OtherBoard } from "../ctx";

/** Which board survives: the other one folds into this one, or this one into the other. */
type Direction = "into_other" | "into_this";

/** What POST /investigations/{id}/merge reports. */
interface MergeResult {
  ok: boolean;
  into: string;
  ttp_reports_moved: number;
  likely_duplicate_ttps: string[];
}

/** After the merge: what moved, the drafts that look like duplicates, and the way to the survivor. */
function Consolidated({ result, onClose }: { result: MergeResult; onClose: () => void }): ReactElement {
  const b = useBoardCtx();
  const nav = useNavigate();
  const elsewhere = result.into !== b.board.investigation.id;
  return (
    <Modal
      title="Consolidated"
      onClose={onClose}
      footer={
        elsewhere ? (
          <Button
            variant="primary"
            onClick={() => {
              onClose();
              void nav(`/w/${b.wsId}/i/${result.into}`);
            }}
          >
            Open the surviving board
          </Button>
        ) : (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        )
      }
    >
      <p>
        The cards, evidence, events, observables, and members now live on the surviving board.{" "}
        {result.ttp_reports_moved
          ? `${plural(result.ttp_reports_moved, "TTP report")} moved with them.`
          : "No TTP reports had to move."}
      </p>
      {result.likely_duplicate_ttps.length > 0 && (
        <div className="callout callout-warn small">
          <div>These drafts look like duplicates (same technique, overlapping systems). Withdraw one of each pair:</div>
          <ul>
            {result.likely_duplicate_ttps.map((d) => (
              <li key={d} className="mono">
                {d}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

/** What happens to which board, in words. */
function DirectionNote({ dir, other }: { dir: Direction; other: OtherBoard }): ReactElement {
  return (
    <div className="callout callout-warn small">
      {dir === "into_this" ? (
        <>
          <b>
            #{other.number} {other.title}
          </b>{" "}
          closes as merged; its cards, evidence, events, observables, members, action requests, and TTP reports move
          here.
        </>
      ) : (
        <>
          <b>This board</b> closes as merged; everything on it, TTP reports included, moves to #{other.number}{" "}
          {other.title}.
        </>
      )}{" "}
      Draft TTP reports that look like duplicates are flagged afterwards.
    </div>
  );
}

export interface ConsolidateDialogProps {
  other: OtherBoard;
  onClose: () => void;
}

/** Merge this board and `other`: either survives, and the other closes as merged. */
export function ConsolidateDialog({ other, onClose }: ConsolidateDialogProps): ReactElement {
  const b = useBoardCtx();
  const inv = b.board.investigation;
  const [dir, setDir] = useState<Direction>("into_this");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MergeResult | null>(null);
  const dup = dir === "into_other" ? inv.id : other.id;
  const survivor = dir === "into_other" ? other.id : inv.id;
  const go = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await api.post<MergeResult>(`/investigations/${dup}/merge`, { into_id: survivor, note });
      setResult(r);
      toast(`Consolidated${r.ttp_reports_moved ? `; ${plural(r.ttp_reports_moved, "TTP report")} moved` : ""}`);
      void b.changed();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  if (result) return <Consolidated result={result} onClose={onClose} />;
  return (
    <Modal
      title="Consolidate two boards"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" icon={<GitMerge size={14} />} busy={busy} onClick={go}>
            Consolidate
          </Button>
        </>
      }
    >
      <Seg
        value={dir}
        onChange={setDir}
        options={[
          { value: "into_this", label: `#${other.number} into this board` },
          { value: "into_other", label: `This board into #${other.number}` },
        ]}
      />
      <DirectionNote dir={dir} other={other} />
      <AutoTextarea
        minRows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Why these are one investigation (optional, recorded on both boards)"
      />
    </Modal>
  );
}
