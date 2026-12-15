import type { ReactElement, ReactNode } from "react";
import { Logo } from "@shared/Logo";

interface SetupCardProps {
  title: string;
  /** A line under the title, if any. */
  lead?: ReactNode;
  children: ReactNode;
}

/** The setup's card on the sign-in page: the logo, its title and the line under it, then what it holds. */
export function SetupCard({ title, lead, children }: SetupCardProps): ReactElement {
  return (
    <div className="login-card setup-card">
      <div className="setup-head">
        <Logo size={30} />
        <div>
          <h1>{title}</h1>
          {lead && <p className="muted small">{lead}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}
