import type { ReactElement } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { LifeBuoy, ListTodo } from "lucide-react";
import { useMe } from "@shared/auth";
import { AppShell, type NavItem } from "@shared/shell";
import { useLiveInvalidate } from "@shared/live";
import { useAssistance, useTasks } from "./data";
import { AssistancePage } from "./AssistancePage";
import { ThreadPage } from "./ThreadPage";
import { TasksPage } from "./TasksPage";
import { BoardPage } from "./BoardPage";

/** The Gold area: Assistance (the Gold role only) and Tasks, with their counts, refreshed on `gold` messages. */
export function GoldApp(): ReactElement {
  const me = useMe();
  useLiveInvalidate(["gold"], [["gold"]]);
  const isGold = me.org_roles.includes("gold");
  const assistance = useAssistance(isGold);
  const tasks = useTasks();
  const openAssist = (assistance.data ?? []).filter((a) => a.status === "open").length;
  const todo = (tasks.data ?? []).filter((t) => t.status === "approved").length;
  const nav: NavItem[] = [
    ...(isGold
      ? [{ to: "/", label: "Assistance", icon: <LifeBuoy size={15} />, end: true, count: openAssist } as NavItem]
      : []),
    { to: "/tasks", label: "Tasks", icon: <ListTodo size={15} />, count: todo },
  ];
  return (
    <AppShell app="gold" nav={nav}>
      <Routes>
        <Route path="/" element={isGold ? <AssistancePage /> : <Navigate to="/tasks" replace />} />
        <Route path="/assistance/:id" element={<ThreadPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/b/:id" element={<BoardPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}
