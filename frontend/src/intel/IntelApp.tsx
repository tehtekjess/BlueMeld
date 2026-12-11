import type { ReactElement } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import {
  BookOpen,
  ClipboardList,
  ClipboardPen,
  FileStack,
  FingerprintPattern,
  Gauge,
  GitCompareArrows,
  Globe,
  Library,
  Megaphone,
  MessageCircleQuestion,
  ShieldAlert,
  Skull,
  Target,
} from "lucide-react";
import { useLabels } from "@shared/auth";
import { AreaPlanPage } from "@shared/plan/AreaPlanPage";
import { AreaQuestionPage } from "@shared/plan/AreaQuestionPage";
import { teamsWaiting, usePlansWaiting } from "@shared/plan/data";
import { RequirementsPage } from "@shared/requirements/RequirementsPage";
import { AppShell, type NavItem } from "@shared/shell";
import { useLiveInvalidate } from "@shared/live";
import { Overview } from "./Overview";
import { Queue } from "./Queue";
import { TtpReview } from "./TtpReview";
import { VersionEditor } from "./VersionEditor";
import { BoardReader } from "./BoardReader";
import { Investigations } from "./Investigations";
import { Actors } from "./Actors";
import { ActorPage } from "./ActorPage";
import { Iocs } from "./Iocs";
import { Overlaps } from "./Overlaps";
import { Cop } from "./Cop";
import { Versions } from "./Versions";
import { VersionDetailPage } from "./VersionDetailPage";
import { ActionRequests } from "./ActionRequests";
import { Bulletins } from "./Bulletins";
import { BulletinComposer } from "./BulletinComposer";
import { Libraries } from "./Libraries";
import { MindMap } from "./MindMap";
import { Questions } from "./Questions";
import { WITH_INTEL } from "./constants";
import { useActionRequests, useQuestionList, useReviewQueue } from "./data";
import { ik, INTEL_TOPICS } from "./keys";

/** An investigation's page here. */
const boardPath = (id: string): string => `/b/${id}`;

/** A team's plan, or the first one to open. */
const PLANS = (
  <AreaPlanPage
    planKey={ik.plan}
    listKey={ik.requirements}
    waitingKey={ik.plansWaiting}
    boardPath={boardPath}
  />
);

/** The Intel console: its pages, the navigation with the queue, action and question counts, and the
 * `intel` live topic that refreshes every Intel query. */
export function IntelApp(): ReactElement {
  const labels = useLabels();
  const queue = useReviewQueue();
  const raised = useActionRequests("raised");
  const asked = useQuestionList("open", "intel");
  const plans = usePlansWaiting(ik.plansWaiting);
  useLiveInvalidate([INTEL_TOPICS.intel], [ik.all]);
  const waiting = (queue.data ?? []).filter((t) => WITH_INTEL.has(t.status) && !t.held).length;
  const nav: NavItem[] = [
    { to: "/", label: "Overview", icon: <Gauge size={15} />, end: true },
    { to: "/plan", label: "Plans", icon: <ClipboardPen size={15} />, count: teamsWaiting(plans.data).size },
    { to: "/queue", label: "Queue", icon: <ClipboardList size={15} />, count: waiting },
    { to: "/investigations", label: labels.investigations || "Investigations", icon: <BookOpen size={15} /> },
    { to: "/actors", label: "Actors", icon: <Skull size={15} /> },
    { to: "/iocs", label: "IOCs", icon: <FingerprintPattern size={15} /> },
    { to: "/overlaps", label: "Overlaps", icon: <GitCompareArrows size={15} /> },
    { to: "/cop", label: "COP", icon: <Globe size={15} /> },
    { to: "/versions", label: "Versions", icon: <FileStack size={15} /> },
    { to: "/actions", label: "Actions", icon: <ShieldAlert size={15} />, count: raised.data?.length ?? 0 },
    { to: "/requirements", label: "Requirements", icon: <Target size={15} /> },
    { to: "/questions", label: "Questions", icon: <MessageCircleQuestion size={15} />, count: asked.data?.length ?? 0 },
    { to: "/bulletins", label: labels.bulletins || "Advisories", icon: <Megaphone size={15} /> },
    { to: "/libraries", label: "Libraries", icon: <Library size={15} /> },
  ];
  return (
    <AppShell app="intel" nav={nav}>
      <Routes>
        <Route path="/" element={<Overview />} />
        <Route path="/queue" element={<Queue />} />
        <Route path="/t/:id" element={<TtpReview />} />
        <Route path="/t/:id/version" element={<VersionEditor />} />
        <Route path="/investigations" element={<Investigations />} />
        <Route path="/b/:id" element={<BoardReader />} />
        <Route path="/w/:wsId/mindmap" element={<MindMap />} />
        <Route path="/actors" element={<Actors />} />
        <Route path="/actors/:id" element={<ActorPage />} />
        <Route path="/iocs" element={<Iocs />} />
        <Route path="/overlaps" element={<Overlaps />} />
        <Route path="/cop" element={<Cop />} />
        <Route path="/versions" element={<Versions />} />
        <Route path="/versions/:vid" element={<VersionDetailPage />} />
        <Route path="/actions" element={<ActionRequests />} />
        <Route path="/bulletins" element={<Bulletins />} />
        <Route path="/bulletins/new" element={<BulletinComposer />} />
        <Route path="/bulletins/:bid" element={<BulletinComposer />} />
        <Route path="/libraries" element={<Libraries />} />
        <Route path="/questions" element={<Questions />} />
        <Route path="/requirements" element={<RequirementsPage listKey={ik.requirements} adds={false} />} />
        <Route path="/plan" element={PLANS} />
        <Route path="/plan/:wsId" element={PLANS} />
        <Route
          path="/plan/:wsId/:pqId"
          element={<AreaQuestionPage planKey={ik.plan} listKey={ik.requirements} boardPath={boardPath} />}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}
