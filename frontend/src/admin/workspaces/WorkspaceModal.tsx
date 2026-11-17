import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { toast, toastError } from "@shared/toast";
import { keys, type AdminWorkspace } from "../data";

/** A team code: a letter, then 1 to 9 letters or digits (it prefixes the team's report keys). */
const TEAM_CODE = /^[A-Z][A-Z0-9]{1,9}$/;
const TEAM_CODE_MAX_LENGTH = 10;

const NO_WORKSPACE: Pick<AdminWorkspace, "name" | "slug" | "code" | "coach_mode"> = {
  name: "",
  slug: "",
  code: "",
  coach_mode: "",
};

interface WorkspaceModalProps {
  /** The workspace to edit, or null to create one. */
  ws: AdminWorkspace | null;
  /** The coach modes a workspace may override the organization's with. */
  modes: string[];
  onClose: () => void;
}

/** Creates or edits a workspace. The slug is fixed once created, the code once the team files a report. */
export function WorkspaceModal({ ws, modes, onClose }: WorkspaceModalProps): ReactElement {
  const qc = useQueryClient();
  const labels = useLabels();
  const initial = ws ?? NO_WORKSPACE;
  const [name, setName] = useState(initial.name);
  const [slug, setSlug] = useState(initial.slug);
  const [code, setCode] = useState(initial.code);
  const [mode, setMode] = useState(initial.coach_mode ?? "");
  const codeOk = TEAM_CODE.test(code.trim().toUpperCase());
  const [busy, setBusy] = useState(false);
  // Create and Save stay disabled while the name is blank or the code is invalid (the code's hint says why)
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      if (ws)
        await api.patch(`/admin/workspaces/${ws.id}`, {
          name: name.trim(),
          coach_mode: mode,
          ...(ws.reports > 0 ? {} : { code: code.trim() }),
        });
      else
        await api.post("/admin/workspaces", {
          name: name.trim(),
          slug: slug.trim() || undefined,
          code: code.trim(),
          coach_mode: mode || undefined,
        });
      await qc.invalidateQueries({ queryKey: keys.workspaces });
      toast(ws ? "Saved" : "Created");
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={ws ? `Edit ${ws.name}` : `New ${(labels.workspace || "workspace").toLowerCase()}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!name.trim() || !codeOk} onClick={save}>
            {ws ? "Save" : "Create"}
          </Button>
        </>
      }
    >
      <Field label="Name">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <CodeField
        ws={ws}
        code={code}
        codeOk={codeOk}
        onChange={setCode}
        management={labels.management || "Management"}
      />
      <Field
        label="Slug"
        hint={
          ws ? "Slugs are fixed once created" : "Used in CSV role imports (lead@slug). Blank derives it from the name."
        }
      >
        <input className="input mono" value={slug} disabled={!!ws} onChange={(e) => setSlug(e.target.value)} />
      </Field>
      <Field label="Coach mode override" hint="Applies only when the organization's coach mode is not locked.">
        <select className="select" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="">Use the organization default</option>
          {modes.map((m) => (
            <option key={m} value={m}>
              {m.charAt(0).toUpperCase() + m.slice(1)}
            </option>
          ))}
        </select>
      </Field>
    </Modal>
  );
}

interface CodeFieldProps {
  ws: AdminWorkspace | null;
  code: string;
  codeOk: boolean;
  onChange: (code: string) => void;
  /** The organization's name for Management, who reads the codes. */
  management: string;
}

/** The team code, upper-cased as typed; fixed once the team has filed a report. */
function CodeField({ ws, code, codeOk, onChange, management }: CodeFieldProps): ReactElement {
  const locked = !!ws && ws.reports > 0;
  return (
    <Field
      label="Team code"
      hint={
        locked
          ? `Fixed: ${ws.code} is already on ${ws.reports} ${ws.reports === 1 ? "report" : "reports"}.`
          : `Starts every report key, e.g. ${code.trim().toUpperCase() || "CYAN"}-T1, so ${management} can see which team filed a report. 2 to 10 letters and digits, starting with a letter; unique; fixed once the team files its first report.`
      }
    >
      <input
        className="input mono"
        value={code}
        disabled={locked}
        maxLength={TEAM_CODE_MAX_LENGTH}
        placeholder="e.g. BLUE1"
        autoCapitalize="characters"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
        aria-invalid={!!code && !codeOk}
      />
    </Field>
  );
}
