import { useMemo, type ReactElement } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, LifeBuoy } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago } from "@shared/format";
import type { AssistanceRequest } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { Tabs } from "@shared/ui/Tabs";
import { AssistStatusBadge } from "./AssistStatusBadge";
import { useAssistance } from "./data";

const TABS = ["open", "answered", "resolved", "all"] as const;
type Tab = (typeof TABS)[number];

/** The `?tab=` value when it names a tab; the open questions otherwise. */
function tabOf(value: string | null): Tab {
  return TABS.find((t) => t === value) ?? "open";
}

/** Gold's queue of questions asked from boards, filtered by status tab and platform (both kept in the URL). */
export function AssistancePage(): ReactElement {
  const labels = useLabels();
  const [params, setParams] = useSearchParams();
  const tab = tabOf(params.get("tab"));
  const platform = params.get("platform") || "";
  const { data, isLoading, error, refetch } = useAssistance();
  const set = (patch: Record<string, string>): void => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  // the platform chosen stays offered when no question names it any more, so the filter never applies unseen
  const platforms = useMemo(
    () => [...new Set([...(data ?? []).map((a) => a.platform), platform].filter(Boolean))].sort(),
    [data, platform],
  );
  const onPlatform = (a: AssistanceRequest): boolean => !platform || a.platform === platform;
  const count = (s: string): number => (data ?? []).filter((a) => a.status === s && onPlatform(a)).length;
  const rows = (data ?? []).filter((a) => (tab === "all" || a.status === tab) && onPlatform(a));

  return (
    <div className="page gd-page">
      <div className="page-head">
        <div className="titles">
          <h1>Assistance</h1>
          <div className="sub">
            Questions asked from boards with "Ask {labels.gold || "Gold"}". Reply in the thread; the team sees your
            answer on their board.
          </div>
        </div>
        {platforms.length > 0 && (
          <PlatformFilter platforms={platforms} value={platform} onChange={(p) => set({ platform: p })} />
        )}
      </div>
      <Tabs<Tab>
        value={tab}
        onChange={(v) => set({ tab: v === "open" ? "" : v })}
        tabs={[
          { value: "open", label: "Open", count: count("open") },
          { value: "answered", label: "Answered", count: count("answered") },
          { value: "resolved", label: "Resolved", count: count("resolved") },
          { value: "all", label: "All" },
        ]}
      />
      {isLoading ? (
        <Loading />
      ) : (
        <AssistanceList rows={rows} tab={tab} error={data ? null : error} onRetry={() => refetch()} />
      )}
    </div>
  );
}

function PlatformFilter({
  platforms,
  value,
  onChange,
}: {
  platforms: string[];
  value: string;
  onChange: (platform: string) => void;
}): ReactElement {
  return (
    <select
      className="select gd-select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Filter by platform"
    >
      <option value="">All platforms</option>
      {platforms.map((p) => (
        <option key={p} value={p}>
          {p}
        </option>
      ))}
    </select>
  );
}

/** The loaded list: a load error (only when nothing loaded), an empty state, or the questions. */
function AssistanceList({
  rows,
  tab,
  error,
  onRetry,
}: {
  rows: AssistanceRequest[];
  tab: Tab;
  error: Error | null;
  onRetry: () => void;
}): ReactElement {
  if (error) return <LoadError error={error} title="Could not load the questions" onRetry={onRetry} />;
  if (rows.length === 0)
    return <Empty icon={<LifeBuoy size={28} />} title={tab === "open" ? "No open questions" : "Nothing here"} />;
  return (
    <ul className="gd-list">
      {rows.map((a) => (
        <li key={a.id}>
          <AssistanceRow a={a} />
        </li>
      ))}
    </ul>
  );
}

function AssistanceRow({ a }: { a: AssistanceRequest }): ReactElement {
  return (
    <Link to={`/assistance/${a.id}`} className="gd-item">
      <div className="gd-item-main">
        <div className="row-wrap">
          {a.platform && <span className="badge badge-gold">{a.platform}</span>}
          <AssistStatusBadge status={a.status} />
          <span className="muted small">
            {a.workspace_name} · #{a.investigation?.number} {a.investigation?.title}
          </span>
        </div>
        <div className="gd-question">{a.question}</div>
        <div className="muted small">
          {a.requested_by_name} · asked {ago(a.created_at)}
          {a.resolved_at && ` · resolved by ${a.resolved_by_name} ${ago(a.resolved_at)}`}
        </div>
      </div>
      <ArrowRight size={16} className="faint" />
    </Link>
  );
}
