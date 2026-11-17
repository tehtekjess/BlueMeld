import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FileUp } from "lucide-react";
import { api, download } from "@shared/api";
import { useRefreshMe } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { toast, toastError } from "@shared/toast";
import { FileButton } from "@shared/ui/FileButton";

/** What importing a kit brought over (`POST /admin/kit`). */
export interface KitImportResult {
  /** The settings the kit set. */
  settings: string[];
  /** How many of each part the import saved, by part. */
  saved: Record<string, number>;
  /** What the import left out, and why. */
  skipped: { part: string; item: string; reason: string }[];
  notes: string[];
}

/** How the result names each part of a kit. */
const PART_LABELS: Record<string, string> = {
  observable_types: "observable types",
  pipeline: "pipeline stages",
  action_catalog: "actions",
  question_bank: "questions in the bank",
  data_sources: "data sources",
  canned_questions: "canned questions",
  ttp_templates: "TTP templates",
  threat_actors: "threat actors",
  requirements: "requirements",
};

const partLabel = (part: string): string => PART_LABELS[part] ?? part.replace(/_/g, " ");

/** The firm kit: download this organization's setup as a file, or load a kit into a new incident's organization. */
export function KitPanel(): ReactElement {
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const [exporting, setExporting] = useState(false);
  const [chosen, setChosen] = useState<File | null>(null);
  const [result, setResult] = useState<KitImportResult | null>(null);

  const exportKit = async (): Promise<void> => {
    setExporting(true);
    try {
      await download("/admin/kit");
      toast("Kit downloaded; the export is recorded in the audit log");
    } catch (e) {
      toastError(e);
    } finally {
      setExporting(false);
    }
  };

  // A refusal leaves the dialog open with the server's reason (Confirm shows it).
  const importKit = async (f: File): Promise<void> => {
    setResult(await api.upload<KitImportResult>("/admin/kit", { file: f }));
    await qc.invalidateQueries({ queryKey: ["admin"] }); // the kit replaces settings, pipeline and catalog
    await refreshMe(); // and the display labels the whole shell reads
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Firm kit</h3>
      </div>
      <div className="panel-pad admin-form">
        <p className="small">
          The organization&apos;s setup as one file: settings, pipeline, action catalog, the question bank and data
          sources, TTP templates, curated threat actors with their briefs, and the requirements on the list. It holds no
          boards, evidence, reports, teams or people. Import a kit only into a new incident&apos;s organization, before
          its first board.
        </p>
        <div className="row wrap">
          <Button icon={<Download size={15} />} busy={exporting} onClick={exportKit}>
            Export kit
          </Button>
          <FileButton
            accept=".json,application/json"
            label="Import kit"
            icon={<FileUp size={15} />}
            onFile={setChosen}
          />
        </div>
        {result && <KitSummary result={result} onDismiss={() => setResult(null)} />}
        {chosen && (
          <Confirm
            title="Import this kit?"
            body={
              <p>
                {chosen.name} replaces this organization&apos;s settings, pipeline, action catalog, question bank, data
                sources, canned questions and TTP templates with the kit&apos;s, and adds its threat actors and
                requirements. Nothing is saved if any part of the kit is refused.
              </p>
            }
            confirmLabel="Import kit"
            onConfirm={() => importKit(chosen)}
            onClose={() => setChosen(null)}
          />
        )}
      </div>
    </section>
  );
}

function KitSummary({ result, onDismiss }: { result: KitImportResult; onDismiss: () => void }): ReactElement {
  const saved = Object.entries(result.saved).map(([part, n]) => `${n} ${partLabel(part)}`);
  const leftOut = result.skipped.length > 0;
  return (
    <div className={`callout ${leftOut ? "callout-warn" : "callout-ok"} small`}>
      <div>
        <div>
          Imported the kit: {result.settings.length} settings
          {saved.length ? `, ${saved.join(", ")}` : ""}.
        </div>
        {leftOut && <div>Left out:</div>}
        {result.skipped.map((s, i) => (
          // the same item may be left out twice (a requirement listed twice), so the place keys it
          <div key={i}>
            {partLabel(s.part)}, {s.item}: {s.reason}
          </div>
        ))}
        {result.notes.map((n) => (
          <div key={n}>{n}</div>
        ))}
      </div>
      <span className="spacer" />
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}
