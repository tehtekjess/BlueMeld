import { useState, type ReactElement } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { errorText, isNotFound } from "@shared/api";
import { useLiveInvalidate } from "@shared/live";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import type { BoardHeader, Card, Investigation } from "@shared/types";
import { BoardPlanBanner } from "./boards/BoardPlanBanner";
import { useBoardActions, useBoardHeader, fetchBoardReplay } from "./boards/data";
import { MergeModal } from "./boards/MergeModal";
import { ReaderHeader } from "./boards/ReaderHeader";
import { ReaderSide, type SideTab } from "./boards/ReaderSide";
import { ReaderStream } from "./boards/ReaderStream";
import { ObservableModal } from "./common/ObservableModal";
import { ReplayOverlay } from "./common/ReplayOverlay";
import { useBoardTtps } from "./common/stream/data";
import { ik, INTEL_TOPICS } from "./keys";

type ReaderModal = null | "merge" | "replay";

/** A team's board, read-only, with Intel notes and merge. */
export function BoardReader(): ReactElement {
  const { id = "" } = useParams();
  // keyed by the board, so a reply, an anchor or a dialog on one board never carries over to another
  return <ReaderPage key={id} id={id} />;
}

function ReaderPage({ id }: { id: string }): ReactElement {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const header = useBoardHeader(id);
  const ttps = useBoardTtps(id);
  const actions = useBoardActions(id);
  useLiveInvalidate([INTEL_TOPICS.investigation(id)], [ik.board(id)]);
  const [tab, setTab] = useState<SideTab>("ttp");
  const [modal, setModal] = useState<ReaderModal>(null);
  const [replyTo, setReplyTo] = useState<Card | null>(null);
  const [anchor, setAnchor] = useState("");
  const [obs, setObs] = useState<string | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ik.board(id) });
    void qc.invalidateQueries({ queryKey: ik.all });
  };

  if (isNotFound(header.error))
    return (
      <div className="page">
        <Empty title="Investigation not found">{errorText(header.error)}</Empty>
      </div>
    );
  if (!header.data)
    return (
      <div className="page">
        <QueryState query={header} errorTitle="Could not load this investigation" />
      </div>
    );
  const h = header.data;
  const inv = h.investigation;
  const postable = inv.raw_status !== "merged" && inv.raw_status !== "closed";

  return (
    <div className="reader">
      <ReaderHeader h={h} onReplay={() => setModal("replay")} onMerge={() => setModal("merge")} />
      {h.workspace && <BoardPlanBanner invId={id} wsId={h.workspace.id} onSummary={() => setTab("summary")} />}
      <MergedCallout inv={inv} />

      <div className="reader-body">
        <ReaderStream
          invId={id}
          h={h}
          ttps={ttps.data ?? []}
          postable={postable}
          replyTo={replyTo}
          onReplyTo={setReplyTo}
          anchor={anchor}
          onAnchor={setAnchor}
          onPosted={refresh}
        />
        <ReaderSide
          invId={id}
          tab={tab}
          onTab={setTab}
          h={h}
          ttpCount={ttps.data?.length}
          actions={actions}
          onObservable={setObs}
        />
      </div>

      <ReaderModals
        id={id}
        h={h}
        modal={modal}
        obs={obs}
        onClose={() => setModal(null)}
        onCloseObservable={() => setObs(null)}
        onMerged={(into) => {
          refresh();
          void navigate(`/b/${into}`);
        }}
      />
    </div>
  );
}

/** Where a merged board went. */
function MergedCallout({ inv }: { inv: Investigation }): ReactElement | null {
  if (inv.raw_status !== "merged" || !inv.merged_into_id) return null;
  return (
    <div className="callout reader-callout small">
      Merged into <Link to={`/b/${inv.merged_into_id}`}>another investigation</Link>.
    </div>
  );
}

interface ReaderModalsProps {
  id: string;
  h: BoardHeader;
  modal: ReaderModal;
  /** The observable whose dialog is open. */
  obs: string | null;
  onClose: () => void;
  onCloseObservable: () => void;
  onMerged: (into: string) => void;
}

function ReaderModals({ id, h, modal, obs, onClose, onCloseObservable, onMerged }: ReaderModalsProps): ReactElement {
  const inv = h.investigation;
  return (
    <>
      {modal === "merge" && <MergeModal inv={inv} onClose={onClose} onDone={onMerged} />}
      {modal === "replay" && (
        <ReplayOverlay
          title={`#${inv.number} ${inv.title}`}
          subtitle={`Draft replay of the board as it stands · ${h.workspace?.name || ""}`}
          load={() => fetchBoardReplay(id)}
          onClose={onClose}
        />
      )}
      {obs && <ObservableModal id={obs} onClose={onCloseObservable} workspaceName={h.workspace?.name} />}
    </>
  );
}
