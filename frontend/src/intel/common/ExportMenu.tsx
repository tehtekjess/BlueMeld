import { useState, type ReactElement, type ReactNode } from "react";
import { Download } from "lucide-react";
import { download } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { useSubmit } from "@shared/ui/useSubmit";

/** Export formats of a version: [format, label]. */
const EXPORT_FORMATS: readonly (readonly [string, string])[] = [
  ["pdf", "PDF report"],
  ["docx", "Word document"],
  ["stix", "STIX 2.1 bundle"],
  ["misp", "MISP event JSON"],
  ["json", "Full version JSON"],
  ["html", "Standalone HTML replay"],
  ["storyboard", "PDF storyboard"],
];

interface ExportMenuProps {
  versionId: string;
  size?: "sm" | "md";
  label?: string;
  /** The version's marking, named in the dialog. */
  tlp?: string;
}

/** Export picker in a modal, so it is never clipped by scrolling tables. */
export function ExportMenu({ versionId, size = "sm", label = "Export", tlp }: ExportMenuProps): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} icon={<Download size={14} />} onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open && (
        <Modal title="Export version" onClose={() => setOpen(false)}>
          <p className="muted small">
            Every export carries the version's TLP marking{tlp ? ` (TLP:${tlp})` : ""}. Exports are audited.
          </p>
          <div className="export-grid">
            {EXPORT_FORMATS.map(([f, l]) => (
              <FormatButton key={f} versionId={versionId} format={f}>
                {l}
              </FormatButton>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

interface FormatButtonProps {
  versionId: string;
  format: string;
  children: ReactNode;
}

/** One export format. Each format guards its own download: a second click while it is in flight sends
 * nothing, whatever the other formats do. */
function FormatButton({ versionId, format, children }: FormatButtonProps): ReactElement {
  const { submit, busy } = useSubmit(() => download(`/versions/${versionId}/export?format=${format}`));
  return (
    <Button busy={busy} onClick={() => void submit()}>
      {children}
    </Button>
  );
}
