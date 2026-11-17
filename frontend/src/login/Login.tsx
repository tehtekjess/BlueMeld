import type { ReactElement } from "react";
import { Logo } from "@shared/Logo";
import { AreaPicker } from "./AreaPicker";
import { DemoAccounts } from "./DemoAccounts";
import { SignInForm } from "./SignInForm";
import { useSignIn } from "./useSignIn";

/** The sign-in page at `/`: the form, or, once signed in with no single destination, the area picker. */
export function Login(): ReactElement {
  const form = useSignIn();
  const showDemo = location.hostname === "localhost" || location.hostname === "127.0.0.1";

  if (form.me) return <AreaPicker me={form.me} onSignOut={form.signOut} />;

  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="row" style={{ gap: 10, marginBottom: 6 }}>
          <Logo size={30} />
          <h1 style={{ fontSize: "1.45em" }}>BlueMeld</h1>
        </div>
        <p className="muted" style={{ marginBottom: 20 }}>
          Investigations, reviews, and reports in one place.
        </p>
        <SignInForm form={form} />
        {showDemo && (
          <DemoAccounts
            onPick={(email, password) => {
              form.setEmail(email);
              form.setPassword(password);
            }}
          />
        )}
      </div>
    </div>
  );
}
