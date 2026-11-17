import { useState, type ReactElement } from "react";
import { Download } from "lucide-react";
import { download } from "@shared/api";
import { fmtTime } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { toast, toastError } from "@shared/toast";
import { TLP_LEVELS, useOrg, type AdminOrg } from "../data";

interface CloseoutPanelProps {
  orgId: string;
}

/** The close-out package's path: every report, or only those marked up to `maxTlp`. */
function closeoutPath(orgId: string, maxTlp: string): string {
  const query = maxTlp ? `?max_tlp=${encodeURIComponent(maxTlp)}` : "";
  return `/organizations/${orgId}/close-out${query}`;
}

/** How to handle the whole package (SPEC 4.17): at the most restricted marking of any version, since
 * the record files cover every version whatever the reports are limited to. */
function handlingNote(org: AdminOrg | undefined): string {
  const records = "the timeline, evidence index and logs hold material from every version, whatever the reports";
  if (!org) return `Handle the package with care: ${records} are limited to.`;
  if (!org.close_out_marking)
    return "No version carries a TLP marking yet; the package still holds all of the incident's records.";
  return `Handle the whole package as TLP:${org.close_out_marking}, the most restricted marking of any version: ${records} are limited to.`;
}

/** Whether the package will be final (SPEC 2.20): built from an archived incident, or from a live one that may still change. */
function ArchivedNote({ org }: { org: AdminOrg | undefined }): ReactElement | null {
  if (!org) return null;
  if (!org.archived_at)
    return (
      <div className="callout callout-warn small">
        The incident is still live, so its data may change after the package is built: archive it first (Organization,
        Archive the incident), so the package is final.
      </div>
    );
  return (
    <div className="callout callout-info small">
      Archived {fmtTime(org.archived_at)} by {org.archived_by_name ?? "the command line"}: the package will be final.
    </div>
  );
}

/** Downloads the close-out package: the incident's final record for the customer. */
export function CloseoutPanel({ orgId }: CloseoutPanelProps): ReactElement {
  const { data: org } = useOrg();
  const [maxTlp, setMaxTlp] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      await download(closeoutPath(orgId, maxTlp));
      toast("Close-out package downloaded; it is recorded in the audit log");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Close-out package</h3>
      </div>
      <div className="panel-pad admin-form">
        <p className="small">
          The incident&apos;s final record for the customer: every accepted version as a PDF and a standalone replay,
          the timeline of every board, the evidence index with every stored file checked against its hash, the action
          and audit logs, and <span className="mono">SHA256SUMS</span> to check them all.
        </p>
        <Field
          label="Reports up to"
          hint="Versions marked above this are left out of reports/. To share reports more widely, share only that folder."
        >
          <select className="select" value={maxTlp} onChange={(e) => setMaxTlp(e.target.value)}>
            <option value="">Every marking</option>
            {(org?.options.tlp ?? TLP_LEVELS).map((t) => (
              <option key={t} value={t}>
                TLP:{t}
              </option>
            ))}
          </select>
        </Field>
        <ArchivedNote org={org} />
        <div className="callout callout-warn small">{handlingNote(org)}</div>
        <div>
          <Button variant="primary" icon={<Download size={15} />} busy={busy} onClick={run}>
            Download close-out package
          </Button>
        </div>
      </div>
    </section>
  );
}
