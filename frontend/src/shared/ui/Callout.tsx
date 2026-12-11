import type { ReactElement, ReactNode } from "react";
import { AlertTriangle, CheckCircle2, CircleAlert, Info } from "lucide-react";
import { cx } from "./cx";

/** What a callout says: something to know, a warning, a failure, or that something went well. */
export type CalloutTone = "info" | "warn" | "danger" | "ok";

const ICONS: Readonly<Record<CalloutTone, typeof Info>> = {
  info: Info,
  warn: AlertTriangle,
  danger: CircleAlert,
  ok: CheckCircle2,
};

export interface CalloutProps {
  tone: CalloutTone;
  children: ReactNode;
  /** A button that does what the callout asks, after its words (Try again). */
  action?: ReactNode;
  /** For a control the callout explains (`aria-describedby`). */
  id?: string;
  /** `status` for one that appears as something changes, so a screen reader reads it. */
  role?: "status" | "alert";
  className?: string;
}

/** A callout in the kit's tones: its icon, one or two sentences, and the action it asks for, if any. Colour marks
 * the tone, and the icon says it too. */
export function Callout({ tone, children, action, id, role, className }: CalloutProps): ReactElement {
  const Icon = ICONS[tone];
  return (
    <div id={id} role={role} className={cx("callout", `callout-${tone}`, "callout-kit small", className)}>
      <Icon size={15} aria-hidden className="callout-icon" />
      <div className="callout-body">
        <div>{children}</div>
        {action && <div className="callout-action">{action}</div>}
      </div>
    </div>
  );
}
