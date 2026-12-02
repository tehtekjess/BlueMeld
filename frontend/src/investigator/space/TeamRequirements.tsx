import { useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight, Target } from "lucide-react";
import { useLabels } from "@shared/auth";
import { standingHere } from "@shared/plan/PlanRequirements";
import { usePlanRequirements } from "@shared/requirements/data";
import "@shared/requirements/requirements.css";
import { qk } from "../data";

const COLLAPSED_KEY = "bluemeld.requirements.collapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function saveCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** Above a team's boards: what Management needs to know about the incident, in order, and where each stands for the
 * team, as its plan says (never the answer); folded to its title when the person folds it, which the browser
 * remembers (SPEC 2.19). Nothing shows while no requirement is open or answered. */
export function TeamRequirements({ wsId }: { wsId: string }): ReactElement | null {
  const labels = useLabels();
  const q = usePlanRequirements(qk.requirements, wsId);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const live = q.data?.requirements ?? [];
  if (!live.length) return null;
  const toggle = (): void => {
    setCollapsed(!collapsed);
    saveCollapsed(!collapsed);
  };
  return (
    <section className="panel req-team" aria-labelledby="req-team-title">
      <button type="button" className="req-team-head" aria-expanded={!collapsed} onClick={toggle}>
        {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        <Target size={14} />
        <span id="req-team-title">What {labels.management || "Management"} needs to know</span>
        <span className="small muted">({live.length})</span>
      </button>
      {!collapsed && (
        <ol className="req-team-list">
          {live.map((r) => (
            <li key={r.id}>
              <span>{r.text}</span> <span className={standingHere(r).badge}>{standingHere(r).label}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
