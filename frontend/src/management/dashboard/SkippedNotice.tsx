import type { ReactElement } from "react";
import type { Skipped } from "./skipped";

/** The versions the last bulk accept skipped, by key, with the server's reason; nothing when none were. */
export function SkippedNotice({ skipped }: { skipped: Skipped[] }): ReactElement | null {
  if (!skipped.length) return null;
  return (
    <div className="callout callout-warn small">
      <div>
        <b>Not accepted:</b>
        <ul className="mg-skipped">
          {skipped.map((s) => (
            <li key={s.id}>
              {s.key}: {s.reason}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
