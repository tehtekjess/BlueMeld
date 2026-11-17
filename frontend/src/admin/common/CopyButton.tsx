import { useState, type ReactElement } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { toast } from "@shared/toast";

/** How long the tick stays after a successful copy. */
const COPIED_FEEDBACK_MS = 1500;

interface CopyButtonProps {
  text: string;
  label?: string;
}

/** A small button that copies `text` to the clipboard and shows a tick for a moment. */
export function CopyButton({ text, label }: CopyButtonProps): ReactElement {
  const [done, setDone] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), COPIED_FEEDBACK_MS);
    } catch {
      toast("Copy failed; select the text and copy it by hand", { error: true });
    }
  };
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={done ? <Check size={14} /> : <Copy size={14} />}
      onClick={copy}
      aria-label={label || "Copy"}
      title={label || "Copy"}
    >
      {label}
    </Button>
  );
}
