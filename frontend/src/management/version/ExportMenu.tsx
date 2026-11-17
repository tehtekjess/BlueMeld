import type { ReactElement } from "react";
import { ChevronDown, Download } from "lucide-react";
import { download } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Menu } from "@shared/ui/Menu";
import { useSubmit } from "@shared/ui/useSubmit";

/** Width of the export menu, in pixels. */
const MENU_WIDTH_PX = 260;

const EXPORTS: readonly { format: string; label: string; hint: string }[] = [
  { format: "pdf", label: "PDF report", hint: "TLP-stamped, for reading and printing" },
  { format: "docx", label: "Word document", hint: "For board packs and edits" },
  { format: "storyboard", label: "Replay storyboard (PDF)", hint: "One page per step" },
  { format: "html", label: "Standalone replay (HTML)", hint: "Plays offline, no network needed" },
];

/** Download a version as PDF, Word, storyboard or standalone replay; every export carries its TLP. One
 * export at a time: the button stays busy until the download arrives. */
export function ExportMenu({ versionId, tlp }: { versionId: string; tlp: string }): ReactElement {
  const { submit: exportAs, busy } = useSubmit((format: string) =>
    download(`/versions/${versionId}/export?format=${format}`),
  );
  return (
    <Menu
      align="right"
      width={MENU_WIDTH_PX}
      trigger={(open) => (
        <Button icon={<Download size={15} />} busy={busy} onClick={open}>
          Export <ChevronDown size={14} />
        </Button>
      )}
    >
      {(close) => (
        <>
          <div className="menu-label">TLP:{tlp} is stamped on every export</div>
          {EXPORTS.map((x) => (
            <button
              key={x.format}
              onClick={() => {
                close();
                void exportAs(x.format); // exportAs toasts its own errors
              }}
            >
              <div>
                <div>{x.label}</div>
                <div className="muted tiny">{x.hint}</div>
              </div>
            </button>
          ))}
        </>
      )}
    </Menu>
  );
}
