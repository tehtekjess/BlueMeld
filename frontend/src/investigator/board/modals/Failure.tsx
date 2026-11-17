// Why a dialog's last step failed, under its fields; what was typed stays.
import type { ReactElement } from "react";

export function Failure({ text }: { text: string | null }): ReactElement | null {
  if (!text) return null;
  return (
    <div className="callout callout-danger small" role="alert">
      {text}
    </div>
  );
}
