import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileJson } from "lucide-react";
import { api } from "@shared/api";
import { LoadError } from "@shared/ui/LoadError";
import { toast, toastError } from "@shared/toast";
import { keys, useOrg } from "./data";
import { FileButton } from "@shared/ui/FileButton";
import { PageHead } from "./common/PageHead";

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;
/** The server's default cap on the bundle, in MB, until the organization says what this server takes. */
const DEFAULT_IMPORT_MAX_MB = 100;

/** Why `f` isn't uploaded: it is larger than the server takes (it would be refused after the whole
 * upload). Null when it may go. */
function tooLarge(f: File, maxMb: number): string | null {
  if (f.size <= maxMb * BYTES_PER_MB) return null;
  return `That file is larger than the ${maxMb} MB the server takes; import it with bluemeld import-attack`;
}

interface ImportResult {
  techniques: number;
  version: string;
}

/** The pinned ATT&CK catalog, and the upload that replaces it with a full Enterprise STIX bundle. */
export function AttackPage(): ReactElement {
  const { data: org, error, refetch } = useOrg();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const maxMb = org?.attack_import_max_mb ?? DEFAULT_IMPORT_MAX_MB;

  const upload = async (f: File): Promise<void> => {
    const refused = tooLarge(f, maxMb);
    if (refused) {
      toast(refused, { error: true });
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const r = await api.upload<ImportResult>("/admin/attack/import", { file: f });
      setResult(r);
      void qc.invalidateQueries({ queryKey: keys.org });
      toast(`Imported ${r.techniques} techniques`);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 820 }}>
      <PageHead
        title="ATT&CK catalog"
        sub="The technique catalog investigators tag and the coach reads. The version is pinned for the organization."
      />
      <section className="panel panel-pad admin-form">
        {error && !org && (
          <LoadError error={error} onRetry={() => refetch()} title="Could not load the pinned version" />
        )}
        <PinnedVersion version={org?.attack_version} />
        <ImportSteps maxMb={maxMb} />
        <div className="row-wrap">
          <FileButton
            accept=".json,application/json"
            label="Upload Enterprise STIX bundle"
            icon={<FileJson size={15} />}
            busy={busy}
            onFile={upload}
          />
          {busy && <span className="small muted">Importing; large bundles take a few seconds…</span>}
        </div>
        {result && (
          <div className="callout callout-ok small">
            Imported {result.techniques} techniques; the organization is now pinned to ATT&CK {result.version}.
          </div>
        )}
      </section>
    </div>
  );
}

/** The organization's pinned ATT&CK version ("…" while it loads), and what importing adds to the bundled subset. */
function PinnedVersion({ version }: { version: string | undefined }): ReactElement {
  const bundled = version === "bundled";
  return (
    <>
      <dl className="kv">
        <dt>Pinned version</dt>
        <dd>
          <span className="badge badge-accent">{bundled ? "Bundled subset" : `ATT&CK ${version ?? "…"}`}</span>
        </dd>
      </dl>
      {bundled && (
        <div className="callout callout-info small">
          BlueMeld starts with a bundled Enterprise subset (about 150 common techniques with plain-language glosses) so
          it works offline. Import the full Enterprise bundle for complete descriptions, detection notes, and every
          sub-technique.
        </div>
      )}
    </>
  );
}

/** Where to get the bundle, how large a one the server takes, and the command for a larger one. */
function ImportSteps({ maxMb }: { maxMb: number }): ReactElement {
  return (
    <>
      <ol className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
        <li>
          Download <span className="mono">enterprise-attack.json</span> from MITRE's{" "}
          <a href="https://github.com/mitre-attack/attack-stix-data" target="_blank" rel="noreferrer">
            attack-stix-data <ExternalLink size={12} />
          </a>{" "}
          repository (pick the release you want to pin).
        </li>
        <li>Upload it here. The import replaces the catalog; glosses for matching IDs are kept.</li>
      </ol>
      <div className="small muted">
        The server takes a bundle of up to {maxMb} MB. For a larger one, run{" "}
        <span className="mono">bluemeld import-attack enterprise-attack.json</span> on the server; it replaces the
        catalog the same way but doesn't change the organization's pinned version.
      </div>
    </>
  );
}
