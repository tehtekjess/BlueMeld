import type { ReactElement } from "react";
import { Logo } from "@shared/Logo";
import { AreaPicker } from "./AreaPicker";
import { DemoAccounts } from "./DemoAccounts";
import { SetupPage } from "./setup/SetupPage";
import { plainHttpFromAfar } from "./setup/setupForm";
import { SignInForm } from "./SignInForm";
import { useSignIn, type SignIn } from "./useSignIn";

/** The sign-in page at `/`: the form, or, once signed in with no single destination, the area picker. While the
 * server has no organization (`/auth/config` says `setup`) it shows "Set up BlueMeld" instead of the form. */
export function Login(): ReactElement {
  const form = useSignIn();

  if (form.me) return <AreaPicker me={form.me} onSignOut={form.signOut} />;

  return (
    <div className="login-wrap">
      {form.config?.setup ? <SetupPage plainHttp={plainHttpFromAfar(window.location)} /> : <SignInCard form={form} />}
    </div>
  );
}

/** The sign-in form's card, with the demo accounts in demo mode. */
function SignInCard({ form }: { form: SignIn }): ReactElement {
  return (
    <div className="login-card">
      <div className="row" style={{ gap: 10, marginBottom: 6 }}>
        <Logo size={30} />
        <h1 style={{ fontSize: "1.45em" }}>BlueMeld</h1>
      </div>
      <p className="muted" style={{ marginBottom: 20 }}>
        Investigations, reviews, and reports in one place.
      </p>
      <SignInForm form={form} />
      {form.config?.demo && (
        <DemoAccounts
          onPick={(email, password) => {
            form.setEmail(email);
            form.setPassword(password);
          }}
        />
      )}
    </div>
  );
}
