import type { ReactElement } from "react";
import { PASSWORD_MIN_CHARS, passwordRule } from "@shared/passwords";
import { Field } from "@shared/ui/Field";
import { RefusalNotice } from "./RefusalNotice";
import type { SetupFlow } from "./useSetup";

/** Step 2: the first admin's name, email and password, typed twice, with the rules the password must meet. */
export function AdminStep({ flow }: { flow: SetupFlow }): ReactElement {
  const { draft: d, problems, busy } = flow;
  return (
    <>
      <div className="setup-row">
        <Field label="Your name" error={problems.adminName}>
          <input
            className="input"
            value={d.adminName}
            onChange={(e) => flow.set("adminName", e.target.value)}
            autoComplete="name"
            disabled={busy}
            autoFocus
          />
        </Field>
        <Field label="Email" error={problems.email}>
          <input
            className="input"
            type="email"
            value={d.email}
            onChange={(e) => flow.set("email", e.target.value)}
            autoComplete="username"
            disabled={busy}
          />
        </Field>
      </div>
      <Field label="Password" hint={passwordRule(PASSWORD_MIN_CHARS)} error={problems.password}>
        <input
          className="input"
          type="password"
          value={d.password}
          onChange={(e) => flow.set("password", e.target.value)}
          autoComplete="new-password"
          disabled={busy}
        />
      </Field>
      <Field label="Password again" error={problems.confirm}>
        <input
          className="input"
          type="password"
          value={d.confirm}
          onChange={(e) => flow.set("confirm", e.target.value)}
          autoComplete="new-password"
          disabled={busy}
        />
      </Field>
      <RefusalNotice refusal={flow.refusal} />
    </>
  );
}
