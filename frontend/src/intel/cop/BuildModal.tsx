import { useState, type ReactElement } from "react";
import { FileUp } from "lucide-react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { isDiagramFile, useCloudDiagramWarning } from "@shared/map/cloudDiagram";
import { useRefreshCop } from "./data";
import type { UploadRow } from "./proposal";

/** POST /cop/build: a CSV is applied at once (counts); a diagram becomes an upload to review. */
interface BuildResponse {
  upload: UploadRow;
  systems_created?: number;
  subnets?: number;
  links?: number;
}

interface BuildResult {
  systems_created: number;
  subnets: number;
  links: number;
}

const plural = (n: number) => (n === 1 ? "" : "s");

interface BuildModalProps {
  onClose: () => void;
  /** A diagram was uploaded; its proposal is reviewed later. */
  onDiagram: (u: UploadRow) => void;
}

/** Build the COP from a CMDB CSV (applied at once) or a network diagram (read by the map agent). */
export function BuildModal({ onClose, onDiagram }: BuildModalProps): ReactElement {
  const refresh = useRefreshCop();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BuildResult | null>(null);
  // a diagram the model policy sends to a cloud model goes only once the person agrees
  const warning = useCloudDiagramWarning();
  const build = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const res = await api.upload<BuildResponse>("/cop/build", { file });
      if (res.systems_created === undefined) {
        onDiagram(res.upload);
        if (res.upload.status === "failed") toast(res.upload.error || "The diagram could not be read", { error: true });
        else
          toast("Diagram uploaded; the map agent is reading it. Review the proposal before anything enters the COP.");
        onClose();
      } else {
        setResult({ systems_created: res.systems_created, subnets: res.subnets ?? 0, links: res.links ?? 0 });
      }
      refresh();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      wide
      title="Build the COP"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{result ? "Done" : "Cancel"}</Button>
          {!result && (
            <Button
              variant="primary"
              icon={<FileUp size={14} />}
              busy={busy}
              disabled={!file}
              onClick={() => void warning.guard(!!file && isDiagramFile(file), build)}
            >
              Build
            </Button>
          )}
        </>
      }
    >
      {result ? (
        <div className="callout callout-ok">
          Added {result.systems_created} new COP system{plural(result.systems_created)}, {result.subnets} subnet
          {plural(result.subnets)}, and {result.links} link{plural(result.links)}. Existing systems matched by hostname
          or IP were updated.
        </div>
      ) : (
        <>
          <CsvHelp />
          <Field label="CSV asset list or network diagram">
            <input
              type="file"
              accept=".csv,.txt,text/csv,image/png,image/jpeg,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </Field>
        </>
      )}
      {warning.dialog}
    </Modal>
  );
}

/** What a CSV and a diagram do, and the CSV's columns. */
function CsvHelp(): ReactElement {
  return (
    <>
      <p className="small">
        <b>A CSV asset list</b> is applied straight away. It uses the same format as a team's environment import (a CMDB
        or asset export). Columns are matched by name, case-insensitive; only a hostname or an IP is required per row.
        Rows that match an existing COP system by hostname or IP update it.
      </p>
      <p className="small">
        <b>A network diagram</b> (PNG, JPG, or PDF) is read by the map agent. You review and edit its proposal before
        anything enters the COP. This needs the organization's model policy to be on.
      </p>
      <table className="table cop-csv-help">
        <tbody>
          <tr>
            <td className="mono small">hostname | host | name</td>
            <td className="small">System name</td>
          </tr>
          <tr>
            <td className="mono small">ip | ip_address | address</td>
            <td className="small">IP address</td>
          </tr>
          <tr>
            <td className="mono small">subnet | cidr | network</td>
            <td className="small">Subnet in CIDR form (creates COP subnets)</td>
          </tr>
          <tr>
            <td className="mono small">role | function | type</td>
            <td className="small">What it does</td>
          </tr>
          <tr>
            <td className="mono small">owner, criticality, notes, kind</td>
            <td className="small">Optional details</td>
          </tr>
          <tr>
            <td className="mono small">runs_on | hypervisor | parent</td>
            <td className="small">Host a VM runs on (by hostname)</td>
          </tr>
        </tbody>
      </table>
      <pre className="card-pre small">
        hostname,ip,subnet,role,criticality{"\n"}DC-01,10.4.1.5,10.4.1.0/24,Domain controller,critical{"\n"}
        FS-01,10.4.1.20,10.4.1.0/24,Finance file server,high
      </pre>
    </>
  );
}
