import { useState, type ReactElement } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { errorText, isNotFound } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { Tabs } from "@shared/ui/Tabs";
import type { ActorProfile } from "@shared/types";
import { useIsLead, useWorkspaces } from "./common/hooks";
import { ActorFormModal } from "./actors/ActorFormModal";
import { ActorHeader } from "./actors/ActorHeader";
import { ActorOverview } from "./actors/ActorOverview";
import { ActorReplayTab } from "./actors/ActorReplayTab";
import { BriefEditor } from "./actors/BriefEditor";
import { useActorProfile } from "./actors/data";
import { MergeActorModal } from "./actors/MergeActorModal";
import { PublishedBriefs } from "./actors/PublishedBriefs";

type ActorTab = "overview" | "brief" | "published" | "replay";

/** One actor: its TTP reports, the live brief and its published versions, and the replay. */
export function ActorPage(): ReactElement {
  const { id = "" } = useParams();
  // keyed by the actor, so an unsaved brief or a picked tab on one actor never carries over to another
  return <ActorView key={id} id={id} />;
}

function ActorView({ id }: { id: string }): ReactElement {
  const isLead = useIsLead();
  const navigate = useNavigate();
  const { name: wsName } = useWorkspaces();
  const q = useActorProfile(id);
  const [tab, setTab] = useState<ActorTab>("overview");
  const [modal, setModal] = useState<null | "edit" | "merge">(null);
  if (isNotFound(q.error))
    return (
      <div className="page">
        <Empty title="Actor not found">{errorText(q.error)}</Empty>
      </div>
    );
  if (!q.data)
    return (
      <div className="page">
        <QueryState query={q} errorTitle="Could not load this actor" />
      </div>
    );
  const a = q.data;
  return (
    <div className="page">
      <ActorHeader
        a={a}
        proposedBy={wsName(a.proposed_workspace_id) || "a team"}
        onEdit={() => setModal("edit")}
        onMerge={() => setModal("merge")}
      />
      {a.description && <p className="actor-desc">{a.description}</p>}
      <ActorStats a={a} />
      <div style={{ marginBottom: 12 }}>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "overview", label: "Overview" },
            { value: "brief", label: "Brief" },
            { value: "published", label: "Published briefs", count: a.brief_versions.length },
            { value: "replay", label: "Replay" },
          ]}
        />
      </div>
      <ActorTabBody tab={tab} a={a} isLead={isLead} onPublished={() => setTab("published")} />
      {modal === "edit" && <ActorFormModal actor={a} onClose={() => setModal(null)} />}
      {modal === "merge" && (
        <MergeActorModal actor={a} onClose={() => setModal(null)} onDone={(into) => navigate(`/actors/${into}`)} />
      )}
    </div>
  );
}

interface ActorTabBodyProps {
  tab: ActorTab;
  a: ActorProfile;
  isLead: boolean;
  onPublished: () => void;
}

function ActorTabBody({ tab, a, isLead, onPublished }: ActorTabBodyProps): ReactElement {
  switch (tab) {
    case "overview":
      return <ActorOverview a={a} />;
    case "brief":
      return <BriefEditor a={a} isLead={isLead} onPublished={onPublished} />;
    case "published":
      return <PublishedBriefs a={a} />;
    case "replay":
      return <ActorReplayTab actorId={a.id} name={a.name} />;
  }
}

const NO_COUNTS: NonNullable<ActorProfile["counts"]> = { reports: 0, accepted: 0, pending: 0 };

/** Report counts and the blue systems the actor touched. */
function ActorStats({ a }: { a: ActorProfile }): ReactElement {
  const labels = useLabels();
  const counts = a.counts ?? NO_COUNTS;
  return (
    <div className="grid-stats" style={{ marginBottom: 14 }}>
      <div className="panel stat">
        <div className="n">{counts.reports}</div>
        <div className="l">TTP reports</div>
      </div>
      <div className="panel stat">
        <div className="n">{counts.accepted}</div>
        <div className="l">Accepted</div>
      </div>
      <div className="panel stat">
        <div className="n">{counts.pending}</div>
        <div className="l">With {labels.management}</div>
      </div>
      <div className="panel stat">
        <div className="n">{a.summary.blue_systems}</div>
        <div className="l">Blue systems touched</div>
      </div>
    </div>
  );
}
