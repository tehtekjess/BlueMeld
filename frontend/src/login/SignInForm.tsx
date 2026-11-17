import type { ReactElement } from "react";
import { errorText } from "@shared/api";
import type { SignIn } from "./useSignIn";

interface OptionsNoticeProps {
  error: unknown;
  onRetry: () => void;
}

/** Says the sign-in options failed to load, so single sign-on may be missing, and offers Try again;
 * password sign-in still works. */
function OptionsNotice({ error, onRetry }: OptionsNoticeProps): ReactElement {
  return (
    <div className="callout callout-warn small" role="alert">
      <div>
        Single sign-on options could not be loaded ({errorText(error)}). You can still sign in with your password.
      </div>
      <button type="button" className="btn btn-sm" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

/** The sign-in form: organization (when the server hosts several), email, password, the error
 * from the last attempt, and single sign-on when the server offers it (or a notice when the
 * server's sign-in options failed to load). */
export function SignInForm({ form }: { form: SignIn }): ReactElement {
  return (
    <form className="col" style={{ gap: 12 }} onSubmit={form.submit}>
      {form.configError !== null && <OptionsNotice error={form.configError} onRetry={form.retryConfig} />}
      {form.config?.multi_org && (
        <div className="field">
          <label htmlFor="org">Organization</label>
          <input
            id="org"
            className="input"
            value={form.org}
            onChange={(e) => form.setOrg(e.target.value)}
            placeholder="organization slug"
          />
        </div>
      )}
      <div className="field">
        <label htmlFor="email">Email</label>
        <input
          id="email"
          className="input"
          type="email"
          autoComplete="username"
          value={form.email}
          onChange={(e) => form.setEmail(e.target.value)}
          autoFocus
          required
        />
      </div>
      <div className="field">
        <label htmlFor="pw">Password</label>
        <input
          id="pw"
          className="input"
          type="password"
          autoComplete="current-password"
          value={form.password}
          onChange={(e) => form.setPassword(e.target.value)}
          required
        />
      </div>
      {form.error && <div className="callout callout-danger small">{form.error}</div>}
      <button className="btn btn-primary btn-lg" type="submit" disabled={form.busy}>
        {form.busy ? "Signing in…" : "Sign in"}
      </button>
      {form.config?.oidc && (
        <a className="btn btn-lg" href="/v1/auth/oidc/start">
          Sign in with SSO
        </a>
      )}
    </form>
  );
}
