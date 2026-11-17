import type { ReactElement } from "react";

/** Validation or save errors as one danger callout; nothing when there are none. */
export function ErrorList({ errors }: { errors: string[] }): ReactElement | null {
  if (!errors.length) return null;
  return (
    <div className="callout callout-danger small">
      <div>
        {errors.map((e, i) => (
          <div key={i}>{e}</div>
        ))}
      </div>
    </div>
  );
}
