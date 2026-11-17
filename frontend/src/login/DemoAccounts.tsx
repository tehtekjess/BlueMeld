import type { ReactElement } from "react";

/** The seeded demo users and what each one does; every demo account's password is `DEMO_PASSWORD`. */
const DEMO: [string, string][] = [
  ["lee@demo.test", "Lead, Blue team 1"],
  ["alice@demo.test", "Investigator, Blue team 1"],
  ["bob@demo.test", "Lead, Blue team 2"],
  ["ivy@demo.test", "Fusion cell analyst"],
  ["ian@demo.test", "Fusion cell lead"],
  ["mara@demo.test", "Management (AMBER)"],
  ["casey@demo.test", "Management (RED)"],
  ["gus@demo.test", "Gold cell"],
  ["nora@demo.test", "Network operations"],
  ["admin@demo.test", "Administrator"],
];

const DEMO_PASSWORD = "bluemeld";

/** A fold-out list of demo accounts (local development only); picking one fills the form. */
export function DemoAccounts({ onPick }: { onPick: (email: string, password: string) => void }): ReactElement {
  return (
    <details className="demo">
      <summary>Demo accounts (password: {DEMO_PASSWORD})</summary>
      <div className="demo-grid">
        {DEMO.map(([e, r]) => (
          <button key={e} type="button" onClick={() => onPick(e, DEMO_PASSWORD)}>
            <span className="mono small">{e}</span>
            <span className="muted tiny">{r}</span>
          </button>
        ))}
      </div>
    </details>
  );
}
