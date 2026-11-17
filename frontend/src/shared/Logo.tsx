import type { ReactElement } from "react";

/** The BlueMeld mark: a card with lines of notes and a spark, `size` pixels square. */
export function Logo({ size = 22 }: { size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="3" y="4" width="26" height="24" rx="5" fill="var(--accent)" />
      <path d="M9 11h9M9 16h14M9 21h7" stroke="var(--on-solid)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="23" cy="11" r="2.4" fill="var(--brand-spark)" />
    </svg>
  );
}
