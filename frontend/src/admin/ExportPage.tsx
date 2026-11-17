import { useState, type ReactElement } from "react";
import { Download } from "lucide-react";
import { download } from "@shared/api";
import { useMe } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { toast, toastError } from "@shared/toast";
import { PageHead } from "./common/PageHead";
import { CloseoutPanel } from "./export/CloseoutPanel";
import { Toggle } from "./common/Toggle";

/** Downloads the whole organization as a ZIP, with or without its evidence files, and the close-out package. */
export function ExportPage(): ReactElement {
  const me = useMe();
  const [evidence, setEvidence] = useState(true);
  const [busy, setBusy] = useState(false);
  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      await download(`/organizations/${me.org.id}/export?include_evidence=${evidence}`);
      toast("Export downloaded; the export is recorded in the audit log");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <PageHead
        title="Organization export"
        sub="Everything the organization holds, for archival, migration, or wiping after an exercise."
      />
      <div className="admin-panels">
        <section className="panel panel-pad admin-form">
          <p className="small">
            The export is a ZIP with one JSON file per table (credentials removed: password hashes, service
            accounts&apos; and webhooks&apos; secrets, and webhook URLs), a <span className="mono">manifest.json</span>,
            a README, and <span className="mono">SHA256SUMS</span> to check every file. With files included, it also
            holds every evidence file, asset list and network diagram under a readable name, each read back against its
            hash; the manifest lists any file that is missing or has changed.
          </p>
          <Toggle
            checked={evidence}
            onChange={setEvidence}
            label="Include files"
            hint="Evidence, asset lists and network diagrams. Can be large. Leave off for a metadata-only archive."
          />
          <div className="callout callout-warn small">
            The export contains everything, including TLP:RED material. Handle and store it accordingly.
          </div>
          <div>
            <Button variant="primary" icon={<Download size={15} />} busy={busy} onClick={run}>
              Download export
            </Button>
          </div>
        </section>
        <CloseoutPanel orgId={me.org.id} />
      </div>
    </div>
  );
}
