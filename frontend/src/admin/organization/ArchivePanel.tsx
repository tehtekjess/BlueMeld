import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore } from "lucide-react";
import { api } from "@shared/api";
import { useRefreshMe } from "@shared/auth";
import { fmtTime } from "@shared/format";
import { toast, toastError } from "@shared/toast";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { keys, type AdminOrg } from "../data";

/** Archive the incident read-only at its end, typing the organization's name to confirm; or, once archived, say
 * since when and unarchive it (SPEC 2.20). It acts at once: it is not part of the page's draft. */
export function ArchivePanel({ org }: { org: AdminOrg }): ReactElement {
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  const act = async (path: string, done: string): Promise<void> => {
    setBusy(true);
    try {
      await api.post(path, {});
      setTyped("");
      await qc.invalidateQueries({ queryKey: keys.org });
      await refreshMe();
      toast(done);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Archive the incident</h3>
      </div>
      <div className="panel-pad admin-form">
        {org.archived_at ? (
          <>
            <div className="callout callout-warn small">
              <Archive size={16} style={{ flex: "0 0 auto" }} />
              <span>
                Archived {fmtTime(org.archived_at)} by {org.archived_by_name ?? "the command line"}: the incident's data
                can't change until it is unarchived. These settings, people, service accounts and webhooks still can.
              </span>
            </div>
            <div>
              <Button
                icon={<ArchiveRestore size={15} />}
                busy={busy}
                onClick={() => void act("/admin/organization/unarchive", "The incident is live again")}
              >
                Unarchive
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="small">
              At the end of the incident, archive it before building the close-out package and the handover. Everything
              stays readable and downloadable, but the incident's data can't change until it is unarchived, and
              background work for it waits.
            </p>
            <Field label="Type the organization's name to confirm">
              <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </Field>
            <div>
              <Button
                variant="danger"
                icon={<Archive size={15} />}
                busy={busy}
                disabled={typed.trim() !== org.name}
                onClick={() => void act("/admin/organization/archive", "The incident is archived and read-only")}
              >
                Archive incident
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
