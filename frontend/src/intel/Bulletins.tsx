import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { Layers, Megaphone, Plus } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import type { Bulletin } from "@shared/types";
import { BulletinRow } from "./bulletins/BulletinRow";
import { useBulletins } from "./bulletins/data";
import { FromTtpsModal } from "./bulletins/FromTtpsModal";
import { PageHead } from "./common/PageHead";

type BTab = "draft" | "scheduled" | "published";

/** The Intel cell's bulletins (advisories): drafts, scheduled and published releases to the teams. */
export function Bulletins(): ReactElement {
  const labels = useLabels();
  const navigate = useNavigate();
  const [tab, setTab] = useState<BTab>("draft");
  const [fromTtps, setFromTtps] = useState(false);
  const q = useBulletins();
  const all = q.data ?? [];
  const noun = labels.bulletin || "Bulletin";
  const count = (status: BTab) => all.filter((b) => b.status === status).length;
  return (
    <div className="page">
      <PageHead
        title={labels.bulletins || "Bulletins"}
        sub={`Sanitized releases to ${labels.workspaces.toLowerCase() || "workspaces"}. They never name the source ${labels.workspace.toLowerCase() || "workspace"} unless the lead chooses to.`}
      >
        <div className="row-wrap">
          <Button icon={<Layers size={15} />} onClick={() => setFromTtps(true)}>
            New from TTP reports
          </Button>
          <Button variant="primary" icon={<Plus size={15} />} onClick={() => navigate("/bulletins/new")}>
            New {noun.toLowerCase()}
          </Button>
        </div>
      </PageHead>
      <div style={{ marginBottom: 12 }}>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "draft", label: "Drafts", count: count("draft") },
            { value: "scheduled", label: "Scheduled", count: count("scheduled") },
            { value: "published", label: "Published", count: count("published") },
          ]}
        />
      </div>
      <BulletinList q={q} tab={tab} plural={(labels.bulletins || "bulletins").toLowerCase()} />
      {fromTtps && (
        <FromTtpsModal onClose={() => setFromTtps(false)} onCreated={(id) => navigate(`/bulletins/${id}`)} />
      )}
    </div>
  );
}

interface BulletinListProps {
  q: UseQueryResult<Bulletin[]>;
  tab: BTab;
  /** The org's word for bulletins, in lower case. */
  plural: string;
}

function BulletinList({ q, tab, plural }: BulletinListProps): ReactElement {
  if (queryFailed(q))
    return <LoadError error={q.error} onRetry={() => q.refetch()} title={`Could not load the ${plural}`} />;
  if (q.isLoading) return <Loading />;
  const rows = (q.data ?? []).filter((b) => b.status === tab);
  if (!rows.length)
    return (
      <div className="panel">
        <Empty icon={<Megaphone size={28} />} title={`No ${tab} ${plural}`} />
      </div>
    );
  return (
    <div className="bul-list">
      {rows.map((b) => (
        <BulletinRow key={b.id} b={b} />
      ))}
    </div>
  );
}
