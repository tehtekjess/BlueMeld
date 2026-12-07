// The investigator area's entry routes: the home redirect and the board link that finds its workspace.
import type { ReactElement } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { isNotFound } from "@shared/api";
import { useMe } from "@shared/auth";
import { LoadError } from "@shared/ui/LoadError";
import { queryFailed } from "@shared/ui/QueryState";
import { useBoard } from "./data";

/** /app/ (and any unknown path) → the plan of the workspace this browser opened last, else of the user's first: a
 * team's plan is its first page (SPEC 2.21). */
export function Home(): ReactElement {
  const me = useMe();
  const last = (() => {
    try {
      return localStorage.getItem("bluemeld.ws");
    } catch {
      return null;
    }
  })();
  const ws = me.workspaces.find((w) => w.id === last) ?? me.workspaces[0];
  if (!ws)
    return (
      <div className="loading-page">
        You are not a member of any {me.org.labels.workspace.toLowerCase() || "workspace"} yet.
      </div>
    );
  return <Navigate to={`/w/${ws.id}/plan`} replace />;
}

/** /app/i/:id → the board inside its workspace (links from other areas and notifications);
 * the query string (`?ttp=`, `?system=`) carries over. Only a 404 is "not found": any other failure
 * says why, with Try again. */
export function BoardRedirect(): ReactElement {
  const { invId = "" } = useParams();
  const { search } = useLocation();
  const board = useBoard(invId); // the board page reads the same cache entry
  if (board.data) return <Navigate to={`/w/${board.data.investigation.workspace_id}/i/${invId}${search}`} replace />;
  if (isNotFound(board.error)) return <div className="loading-page">Investigation not found.</div>;
  if (queryFailed(board))
    return (
      <div className="loading-page">
        <LoadError error={board.error} title="Could not open the investigation" onRetry={() => void board.refetch()} />
      </div>
    );
  return <div className="loading-page">Opening…</div>;
}
