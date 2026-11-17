import { useRef, type ReactElement, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { Button } from "@shared/ui/Button";

interface FileButtonProps {
  accept?: string;
  label: string;
  onFile: (f: File) => void;
  busy?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
}

/** A button that opens a file picker and hands the chosen file to `onFile`. */
export function FileButton({ accept, label, onFile, busy, disabled, icon }: FileButtonProps): ReactElement {
  const ref = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={accept}
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFile(f);
        }}
      />
      <Button icon={icon ?? <Upload size={15} />} busy={busy} disabled={disabled} onClick={() => ref.current?.click()}>
        {label}
      </Button>
    </>
  );
}
