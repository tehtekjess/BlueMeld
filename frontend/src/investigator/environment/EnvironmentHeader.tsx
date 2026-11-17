// The Environment page's title and its three upload buttons (with their hidden file inputs).
import { useRef, type ReactElement, type RefObject } from "react";
import { FileUp, Map as MapIcon, Upload } from "lucide-react";
import { Button } from "@shared/ui/Button";

export interface EnvironmentHeaderProps {
  /** The organization's model policy is off: only a CSV can be read. */
  noModel: boolean;
  onCsv: (f: File) => Promise<void>;
  onUpload: (f: File) => Promise<void>;
  onOrgMap: (f: File) => Promise<void>;
}

/** A hidden file input; once its upload is handled, it is cleared so the same file can be picked again. */
function FileInput({
  inputRef,
  accept,
  label,
  onFile,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  accept: string;
  label: string;
  onFile: (f: File) => Promise<void>;
}): ReactElement {
  return (
    <input
      ref={inputRef}
      type="file"
      accept={accept}
      hidden
      aria-label={label}
      onChange={(e) => {
        const input = e.target;
        const file = input.files?.[0];
        if (!file) return;
        // onFile shows its own errors and never rejects
        void onFile(file).then(() => {
          input.value = "";
        });
      }}
    />
  );
}

/** The page title, and buttons to import a systems CSV, upload a diagram or list, or import the organization map. */
export function EnvironmentHeader({ noModel, onCsv, onUpload, onOrgMap }: EnvironmentHeaderProps): ReactElement {
  const csvRef = useRef<HTMLInputElement | null>(null);
  const upRef = useRef<HTMLInputElement | null>(null);
  const orgRef = useRef<HTMLInputElement | null>(null);
  return (
    <div className="page-head">
      <div className="titles">
        <h1>Environment</h1>
        <div className="sub">
          What the team knows about the network it defends. It seeds the network map and grounds the coach's questions.
        </div>
      </div>
      <Button
        icon={<FileUp size={15} />}
        onClick={() => csvRef.current?.click()}
        title="Columns: hostname, ip, role, subnet, owner, criticality, notes, runs_on, kind. You review the rows before anything is added."
      >
        Import systems CSV
      </Button>
      <Button icon={<Upload size={15} />} onClick={() => upRef.current?.click()}>
        Upload diagram or list
      </Button>
      <Button
        variant="primary"
        icon={<MapIcon size={15} />}
        onClick={() => orgRef.current?.click()}
        title={
          noModel
            ? "Your organization's model policy is off, so only a CSV asset list can be read (a diagram needs a model). Places the result in blue space after review."
            : "Places the result in blue space after review"
        }
      >
        Import organization map
      </Button>
      <FileInput inputRef={csvRef} accept=".csv,text/csv" label="Systems CSV" onFile={onCsv} />
      <FileInput
        inputRef={upRef}
        accept=".csv,.txt,image/png,image/jpeg,application/pdf"
        label="Diagram or list"
        onFile={onUpload}
      />
      <FileInput
        inputRef={orgRef}
        accept={noModel ? ".csv,text/csv" : ".csv,image/png,image/jpeg,application/pdf"}
        label="Organization map"
        onFile={onOrgMap}
      />
    </div>
  );
}
