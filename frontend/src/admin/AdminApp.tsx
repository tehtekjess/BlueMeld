import type { ReactElement } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import {
  Building2,
  Download,
  FileClock,
  GitBranch,
  KeyRound,
  ListChecks,
  Bot,
  Shield,
  Shapes,
  Users,
  LayoutGrid,
} from "lucide-react";
import { useLabels } from "@shared/auth";
import { AppShell, type NavItem } from "@shared/shell";
import { OrganizationPage } from "./OrganizationPage";
import { PipelinePage } from "./PipelinePage";
import { UsersPage } from "./UsersPage";
import { WorkspacesPage } from "./WorkspacesPage";
import { IntegrationsPage } from "./IntegrationsPage";
import { ActionCatalogPage } from "./ActionCatalogPage";
import { ObservableTypesPage } from "./ObservableTypesPage";
import { AttackPage } from "./AttackPage";
import { ExportPage } from "./ExportPage";
import { AuditPage } from "./AuditPage";
import { AgentLogPage } from "./AgentLogPage";

/** The Admin area: its pages and their navigation. Admin subscribes to no live topic. */
export function AdminApp(): ReactElement {
  const labels = useLabels();
  const nav: NavItem[] = [
    { to: "/", label: "Organization", icon: <Building2 size={15} />, end: true },
    { to: "/pipeline", label: "Pipeline", icon: <GitBranch size={15} /> },
    { to: "/users", label: "Users", icon: <Users size={15} /> },
    { to: "/workspaces", label: labels.workspaces || "Workspaces", icon: <LayoutGrid size={15} /> },
    { to: "/integrations", label: "Integrations", icon: <KeyRound size={15} /> },
    { to: "/actions", label: "Action catalog", icon: <ListChecks size={15} /> },
    { to: "/observable-types", label: "Observable types", icon: <Shapes size={15} /> },
    { to: "/attack", label: "ATT&CK", icon: <Shield size={15} /> },
    { to: "/audit", label: "Audit", icon: <FileClock size={15} /> },
    { to: "/agents", label: "Agent log", icon: <Bot size={15} /> },
    { to: "/export", label: "Export", icon: <Download size={15} /> },
  ];
  return (
    <AppShell app="admin" nav={nav}>
      <Routes>
        <Route path="/" element={<OrganizationPage />} />
        <Route path="/pipeline" element={<PipelinePage />} />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/workspaces" element={<WorkspacesPage />} />
        <Route path="/integrations" element={<IntegrationsPage />} />
        <Route path="/actions" element={<ActionCatalogPage />} />
        <Route path="/observable-types" element={<ObservableTypesPage />} />
        <Route path="/attack" element={<AttackPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/agents" element={<AgentLogPage />} />
        <Route path="/export" element={<ExportPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}
