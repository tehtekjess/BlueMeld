// The warning before a diagram goes to a cloud model: PII redaction covers the text sent to a model,
// never an image, so the person decides whether the diagram leaves as it is (SPEC 4.13). The team's
// Environment page and the Intel cell's COP build both ask with it.
import { useState, type ReactElement } from "react";
import { useMe } from "../auth";
import { Confirm } from "../ui/Confirm";

/** The file extensions and content types the server reads as an asset list; anything else is a diagram. */
const LIST_EXTENSIONS: readonly string[] = [".csv", ".txt"];
const LIST_TYPES: readonly string[] = ["text/csv", "text/plain"];

/** Whether the server takes this file as a diagram (for the map agent) rather than an asset list. */
export function isDiagramFile(f: File): boolean {
  const name = f.name.toLowerCase();
  return !LIST_EXTENSIONS.some((ext) => name.endsWith(ext)) && !LIST_TYPES.includes(f.type);
}

export interface CloudDiagramWarning {
  /** Run `send` now, or, when it would send a diagram to a cloud model, once the person agrees. */
  guard: (isDiagram: boolean, send: () => Promise<void>) => Promise<void>;
  /** The warning while it is open; render it. */
  dialog: ReactElement | null;
}

/** Ask before a diagram goes to a cloud model, when the organization's model policy is `cloud`. Cancel
 * sends nothing. */
export function useCloudDiagramWarning(): CloudDiagramWarning {
  const cloud = useMe().org.model_policy === "cloud";
  const [pending, setPending] = useState<(() => Promise<void>) | null>(null);
  const guard = async (isDiagram: boolean, send: () => Promise<void>): Promise<void> => {
    if (cloud && isDiagram) setPending(() => send);
    else await send();
  };
  const dialog = pending && (
    <Confirm
      title="Send this diagram to a cloud model?"
      body="The map agent reads it with a cloud model. PII redaction covers text only, so the image is sent as it is, with every name, address and label drawn on it. A CSV asset list needs no model."
      confirmLabel="Send it"
      onConfirm={pending}
      onClose={() => setPending(null)}
    />
  );
  return { guard, dialog };
}
