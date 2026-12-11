import { useEffect, type ReactElement } from "react";
import { Outlet, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ClipboardList, Megaphone, Network, Server, Users } from "lucide-react";
import { api } from "@shared/api";
import { useMe } from "@shared/auth";
import { boardPlanKey } from "@shared/plan/linkData";
import { planListKey } from "@shared/plan/listData";
import { investigationPlansKey } from "@shared/plan/techData";
import { AppShell } from "@shared/shell";
import { Menu } from "@shared/ui/Menu";
import { useLiveInvalidate } from "@shared/live";
import type { Bulletin, Me } from "@shared/types";
import { useUnseenCount } from "./bulletinsSeen";
import { isCardPost, isPlanChange, qk } from "./data";
import { SystemPanelProvider } from "./systems/SystemPanel";
import { CopNotice } from "./cop/CopNotice";

type MyWorkspace = Me["workspaces"][number];

/** The workspace frame: navigation, the COP release notice, the system panel (`?system=`), and
 * live invalidation of workspace-level lists on `ws:` messages. */
export function WorkspaceLayout(): ReactElement {
  const { wsId = "" } = useParams();
  const me = useMe();
  const labels = me.org.labels;
  const ws = me.workspaces.find((w) => w.id === wsId);
  useEffect(() => {
    try {
      localStorage.setItem("bluemeld.ws", wsId);
    } catch {
      /* ignore */
    }
  }, [wsId]);
  const bulletins = useQuery({
    queryKey: qk.bulletins(wsId),
    queryFn: () => api.get<Bulletin[]>(`/workspaces/${wsId}/bulletins`),
    enabled: !!ws,
  });
  useWorkspaceLive(wsId, !!ws, me.user.id);
  const unseen = useUnseenCount(wsId, bulletins.data);

  if (!ws)
    return (
      <div className="loading-page">That {labels.workspace.toLowerCase() || "workspace"} is not available to you.</div>
    );

  const base = `/w/${wsId}`;
  return (
    <AppShell
      app="investigator"
      subtitle={
        <WorkspaceSwitcher current={ws} workspaces={me.workspaces} heading={labels.workspaces || "Workspaces"} />
      }
      nav={[
        { to: `${base}/plan`, label: "Plan", icon: <ClipboardList size={15} /> },
        { to: base, label: labels.investigations || "Investigations", icon: <Network size={15} />, end: true },
        { to: `${base}/environment`, label: "Environment", icon: <Server size={15} /> },
        {
          to: `${base}/bulletins`,
          label: labels.bulletins || "Bulletins",
          icon: <Megaphone size={15} />,
          count: unseen,
        },
        { to: `${base}/attack`, label: "ATT&CK", icon: <BookOpen size={15} /> },
        { to: `${base}/briefs`, label: "Actor briefs", icon: <Users size={15} /> },
      ]}
    >
      <SystemPanelProvider key={wsId} wsId={wsId}>
        <div className="ws-frame">
          <CopNotice wsId={wsId} />
          <div className="ws-outlet">
            <Outlet />
          </div>
        </div>
      </SystemPanelProvider>
    </AppShell>
  );
}

/** Messages on a workspace's topic that reload only their own list: an actor brief shared with the teams, the
 * requirements (SPEC 2.19), and the team's plan (2.21). */
const OWN_LIST_MESSAGES: ReadonlySet<string> = new Set(["briefs", "requirements", "plan"]);

function reloadsOnlyItsOwn(m: { type: string }): boolean {
  return OWN_LIST_MESSAGES.has(m.type);
}

/** Live invalidation of workspace-level lists on `ws:` messages (while the workspace is open to
 * this user), skipping this user's own position saves, which the screen already shows, and a card
 * posted on a board wherever it changes nothing (DEV.md quirk 19). */
function useWorkspaceLive(wsId: string, active: boolean, userId: string): void {
  // The boards and their TTP reports (a card can be a report's comment): any workspace message but one that
  // reloads only its own list.
  useLiveInvalidate([active ? `ws:${wsId}` : null], [qk.list(wsId), qk.wsTtps(wsId)], {
    filter: (m) => !reloadsOnlyItsOwn(m),
  });
  // Bulletins and COP releases: any but a card post, or one that reloads only its own list.
  useLiveInvalidate([active ? `ws:${wsId}` : null], [qk.bulletins(wsId), qk.copReleases(wsId)], {
    filter: (m) => !isCardPost(m) && !reloadsOnlyItsOwn(m),
  });
  // The actor briefs shared with the teams: only when one is published.
  useLiveInvalidate([active ? `ws:${wsId}` : null], [qk.briefs], { filter: (m) => m.type === "briefs" });
  // The link chart and its questions: skip our own pin saves (the chart already shows them).
  useLiveInvalidate(
    [active ? `ws:${wsId}` : null],
    [qk.chart(wsId), ["questions", wsId], ["questions-returned", wsId]],
    {
      filter: (m) => !(m.type === "chart_positions" && m.by === userId) && !reloadsOnlyItsOwn(m),
    },
  );
  // What Management needs to know, and the plan's hypotheses and questions, which name the requirements on the list:
  // only when the requirements change.
  useLiveInvalidate(
    [active ? `ws:${wsId}` : null],
    [qk.requirements, planListKey(qk.plan(wsId)), investigationPlansKey(qk.plan(wsId))],
    { filter: (m) => m.type === "requirements" },
  );
  // The team's plan: only when it changes; and what it lists, its questions' investigation plans, and what a board shows
  // of it, which name the team's boards and count its TTP reports, when one of those does.
  useLiveInvalidate([active ? `ws:${wsId}` : null], [qk.plan(wsId)], { filter: (m) => m.type === "plan" });
  useLiveInvalidate(
    [active ? `ws:${wsId}` : null],
    [planListKey(qk.plan(wsId)), investigationPlansKey(qk.plan(wsId)), boardPlanKey(qk.plan(wsId))],
    { filter: isPlanChange },
  );
  // Systems and the map: skip our own position saves (the canvas already shows them).
  useLiveInvalidate(
    [active ? `ws:${wsId}` : null],
    [
      qk.systems(wsId),
      ["system"],
      ["system-events"],
      qk.map(wsId),
      qk.mergeSuggestions(wsId),
      qk.env(wsId),
      qk.subnets(wsId),
      ["cop-diff"],
    ],
    {
      filter: (m) =>
        !(m.type === "map_positions" && m.by === userId) &&
        !["chart", "chart_positions", "questions"].includes(m.type) &&
        !isCardPost(m) &&
        !reloadsOnlyItsOwn(m),
    },
  );
}

/** The current workspace's name; a menu to switch when the user has more than one. */
function WorkspaceSwitcher({
  current,
  workspaces,
  heading,
}: {
  current: MyWorkspace;
  workspaces: MyWorkspace[];
  heading: string;
}): ReactElement {
  const nav = useNavigate();
  if (workspaces.length <= 1) return <span className="badge badge-outline">{current.name}</span>;
  return (
    <Menu
      trigger={(open) => (
        <button className="btn btn-sm ws-switch" onClick={open}>
          {current.name} ▾
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="menu-label">{heading}</div>
          {workspaces.map((w) => (
            <button
              key={w.id}
              onClick={() => {
                close();
                void nav(`/w/${w.id}/plan`);
              }}
            >
              {w.name} <span className="faint small">{w.roles.join(", ")}</span>
            </button>
          ))}
        </>
      )}
    </Menu>
  );
}
