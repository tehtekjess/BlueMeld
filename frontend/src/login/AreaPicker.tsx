import type { ReactElement } from "react";
import { APP_PATHS } from "@shared/auth";
import { Logo } from "@shared/Logo";
import type { AppKey, Me } from "@shared/types";

/** Each area's name (from the organization's labels where it renames one) and what people do there. */
function areaNames(labels: Me["org"]["labels"]): Record<AppKey, [string, string]> {
  return {
    investigator: [labels.workspaces || "Workspaces", "Work your boards"],
    intel: [labels.intel_cell || "Intel cell", "Vet, enrich, forward"],
    management: [labels.management || "Management", "Read, decide, replay"],
    gold: [labels.gold || "Gold team", "Assistance and tasks"],
    admin: ["Admin", "Users, pipeline, integrations"],
  };
}

/** The signed-in card: a link to each area the user may open, or a note that they have none yet. */
export function AreaPicker({ me, onSignOut }: { me: Me; onSignOut: () => void }): ReactElement {
  const labels = me.org.labels;
  const names = areaNames(labels);
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="row" style={{ gap: 10, marginBottom: 18 }}>
          <Logo size={30} />
          <div>
            <h1 style={{ fontSize: "1.3em" }}>Welcome, {me.user.name}</h1>
            <div className="muted small">{me.org.name}</div>
          </div>
        </div>
        {me.apps.length ? (
          <div className="col" style={{ gap: 8 }}>
            {me.apps.map((a) => (
              <a key={a} className="app-pick" href={APP_PATHS[a]}>
                <b>{names[a][0]}</b>
                <span className="muted small">{names[a][1]}</span>
              </a>
            ))}
          </div>
        ) : (
          <div className="callout callout-info small" role="status">
            Your account has no areas to open yet. Ask an administrator to add you to a{" "}
            {(labels.workspace || "workspace").toLowerCase()} or to give you a role.
          </div>
        )}
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
