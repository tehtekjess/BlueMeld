import type { ReactElement } from "react";
import { ShieldAlert } from "lucide-react";
import { Field } from "@shared/ui/Field";
import { Toggle } from "../common/Toggle";
import { localAccountsLocked, type OrgPanelProps } from "./orgDraft";

/** The organization's name and whether people may sign in with a password. */
export function GeneralPanel({ org, draft: d, set }: OrgPanelProps): ReactElement {
  const localLocked = localAccountsLocked(org);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>General</h3>
      </div>
      <div className="panel-pad admin-form">
        <Field label="Organization name" htmlFor="org-name">
          <input id="org-name" className="input" value={d.name} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <Toggle
          checked={d.local_accounts}
          onChange={(v) => set("local_accounts", v)}
          disabled={localLocked && d.local_accounts}
          label="Local accounts"
          hint={
            localLocked
              ? "Allow email and password sign-in. SSO (OIDC) is not configured on this server, so local accounts must stay on: turning them off would lock everyone out, including you."
              : "Allow email and password sign-in. Turn off to require SSO (OIDC)."
          }
        />
        <div className="small muted" data-testid="oidc-status">
          {org.oidc_configured
            ? "SSO (OIDC) is configured on this server."
            : "SSO (OIDC) is not configured on this server (BLUEMELD_OIDC_* settings)."}
        </div>
        {!d.local_accounts && org.local_accounts && org.oidc_configured && (
          <div className="callout callout-warn small">
            <ShieldAlert size={16} style={{ flex: "0 0 auto" }} />
            <span>
              Everyone, including you, will have to sign in with SSO. Check that your own SSO sign-in works before you
              save.
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
