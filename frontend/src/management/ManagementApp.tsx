import type { ReactElement } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import {
  ClipboardPen,
  FileText,
  FolderOpen,
  Gauge,
  Map as MapIcon,
  Megaphone,
  ShieldAlert,
  Target,
  Users,
} from "lucide-react";
import { useLabels, useMe } from "@shared/auth";
import { AreaPlanPage } from "@shared/plan/AreaPlanPage";
import { AreaQuestionPage } from "@shared/plan/AreaQuestionPage";
import { teamsWaiting, usePlansWaiting } from "@shared/plan/data";
import { RequirementsPage } from "@shared/requirements/RequirementsPage";
import { AppShell, type NavItem } from "@shared/shell";
import { useLiveInvalidate } from "@shared/live";
import { mk, useBulletins, useDashboard } from "./data";
import { DashboardPage } from "./DashboardPage";
import { VersionsPage } from "./VersionsPage";
import { VersionPage } from "./VersionPage";
import { LiveInvestigationPage } from "./LiveInvestigationPage";
import { ActorPage } from "./ActorPage";
import { ActorsPage } from "./ActorsPage";
import { BriefPage } from "./BriefPage";
import { CopPage } from "./CopPage";
import { ActionsPage } from "./ActionsPage";
import { BulletinsPage } from "./BulletinsPage";
import { BoardsPage } from "./BoardsPage";

/** A count for a navigation badge: no badge when there is nothing to count. */
const badge = (n: number | undefined): number | undefined => (n === 0 ? undefined : n);

/** An investigation's page here. */
const boardPath = (id: string): string => `/i/${id}`;

/** A team's plan, or the first one to open. */
const PLANS = (
  <AreaPlanPage
    planKey={mk.plan}
    listKey={mk.requirements}
    waitingKey={mk.plansWaiting}
    boardPath={boardPath}
  />
);

/** The Management portal: its pages and the navigation with the report, bulletin and action counts, refreshed
 * on `mgmt` messages. */
export function ManagementApp(): ReactElement {
  const labels = useLabels();
  const readsLive = useMe().org.management_view === "live";
  useLiveInvalidate(["mgmt"], [["mgmt"]]);
  const { data } = useDashboard();
  const bulletins = useBulletins();
  const plans = usePlansWaiting(mk.plansWaiting);
  const unacked = (bulletins.data ?? []).filter((b) => !b.acknowledged).length;
  const nav: NavItem[] = [
    { to: "/", label: "Dashboard", icon: <Gauge size={15} />, end: true },
    { to: "/plan", label: "Plans", icon: <ClipboardPen size={15} />, count: badge(teamsWaiting(plans.data).size) },
    {
      to: "/versions",
      label: "Reports",
      icon: <FileText size={15} />,
      count: badge(data?.awaiting_decision.length),
    },
    // every team's boards, live: only when the organization lets Management read them all (SPEC 3.12)
    ...(readsLive
      ? [{ to: "/boards", label: labels.investigations || "Investigations", icon: <FolderOpen size={15} /> }]
      : []),
    { to: "/requirements", label: "Requirements", icon: <Target size={15} /> },
    { to: "/actors", label: "Actors", icon: <Users size={15} /> },
    { to: "/cop", label: "COP", icon: <MapIcon size={15} /> },
    {
      to: "/bulletins",
      label: labels.bulletins || "Advisories",
      icon: <Megaphone size={15} />,
      count: badge(unacked),
    },
    {
      to: "/actions",
      label: "Actions",
      icon: <ShieldAlert size={15} />,
      count: badge(data?.action_requests_awaiting),
    },
  ];
  return (
    <AppShell app="management" nav={nav}>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/versions" element={<VersionsPage />} />
        <Route path="/v/:id" element={<VersionPage />} />
        <Route path="/i/:id" element={<LiveInvestigationPage />} />
        <Route path="/boards" element={<BoardsPage />} />
        <Route path="/actors" element={<ActorsPage />} />
        <Route path="/actors/:id" element={<ActorPage />} />
        <Route path="/briefs/:id" element={<BriefPage />} />
        <Route path="/cop" element={<CopPage />} />
        <Route path="/bulletins" element={<BulletinsPage />} />
        <Route path="/actions" element={<ActionsPage />} />
        <Route path="/requirements" element={<RequirementsPage listKey={mk.requirements} adds />} />
        <Route path="/plan" element={PLANS} />
        <Route path="/plan/:wsId" element={PLANS} />
        <Route
          path="/plan/:wsId/:pqId"
          element={<AreaQuestionPage planKey={mk.plan} listKey={mk.requirements} boardPath={boardPath} />}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}
