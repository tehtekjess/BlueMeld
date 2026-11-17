import { useState, type ReactElement } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { isNotFound } from "@shared/api";
import { useLabels } from "@shared/auth";
import { fmtTime } from "@shared/format";
import type { Bulletin } from "@shared/types";
import { toast } from "@shared/toast";
import { Confirm } from "@shared/ui/Confirm";
import { Empty } from "@shared/ui/Empty";
import { QueryState } from "@shared/ui/QueryState";
import { useSubmit } from "@shared/ui/useSubmit";
import { ComposerAside } from "./bulletins/ComposerAside";
import { ComposerFields } from "./bulletins/ComposerFields";
import { ComposerHead } from "./bulletins/ComposerHead";
import { deleteBulletin, publishBulletin } from "./bulletins/data";
import { PublishModal } from "./bulletins/PublishModal";
import { useBulletinForm } from "./bulletins/useBulletinForm";
import { useIsLead, useWorkspaces } from "./common/hooks";
import { ik } from "./keys";

/** The page for a saved bulletin without its data: "Not found" for a 404, otherwise Loading, or LoadError
 * with Try again. Null once the bulletin has loaded. */
function unloadedPage(q: UseQueryResult<Bulletin>, noun: string): ReactElement | null {
  if (isNotFound(q.error))
    return (
      <div className="page">
        <Empty title="Not found" />
      </div>
    );
  if (q.data) return null;
  return (
    <div className="page">
      <QueryState query={q} errorTitle={`Could not load this ${(noun || "bulletin").toLowerCase()}`} />
    </div>
  );
}

/** Compose a bulletin (`/bulletins/new`) or edit a draft (`/bulletins/:bid`); a published one is
 * read-only. The Intel lead publishes or schedules it. */
export function BulletinComposer(): ReactElement {
  const { bid } = useParams();
  const page = useComposerPage(bid);
  return <ComposerPage key={page.key} bid={bid} onCreated={page.onCreated} />;
}

/** Which composer the route shows: a new one whenever the page moves to another bulletin, so one bulletin's
 * unsaved edits never carry over to another's; but the same one when a new bulletin's first save gives it its
 * own URL, so what was typed meanwhile stays. */
function useComposerPage(bid: string | undefined): { key: number; onCreated: (id: string) => void } {
  const [created, setCreated] = useState<string | null>(null);
  const [page, setPage] = useState({ bid, key: 0 });
  if (page.bid !== bid) {
    const ownDraft = page.bid === undefined && bid !== undefined && bid === created;
    setPage({ bid, key: ownDraft ? page.key : page.key + 1 });
  }
  return { key: page.key, onCreated: setCreated };
}

interface ComposerPageProps {
  bid: string | undefined;
  /** A new bulletin was created with this id (its URL changes next). */
  onCreated: (id: string) => void;
}

function ComposerPage({ bid, onCreated }: ComposerPageProps): ReactElement {
  const labels = useLabels();
  const isLead = useIsLead();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { query: workspaces, name: wsName } = useWorkspaces();
  const { q, form, set, dirty, save } = useBulletinForm(bid, isLead, onCreated);
  const [publish, setPublish] = useState(false);
  const [del, setDel] = useState(false);
  const b = q.data;
  const readOnly = b?.status === "published";

  const { submit: handleSave, busy: saving } = useSubmit(async () => {
    if (await save()) toast("Saved");
  });
  const handlePublish = async (when: string | null) => {
    const id = dirty || !bid ? await save() : bid;
    if (!id) return;
    const res = await publishBulletin(id, when);
    const noun = labels.bulletin || "Bulletin";
    toast(res.status === "scheduled" ? `Scheduled for ${fmtTime(res.scheduled_for)}` : `${noun} published`);
    void qc.invalidateQueries({ queryKey: ik.all });
    void navigate("/bulletins");
  };
  const handleDelete = async (id: string) => {
    await deleteBulletin(id); // a failure stays in the dialog
    void qc.invalidateQueries({ queryKey: ik.bulletins });
    void navigate("/bulletins");
  };

  const unloaded = bid ? unloadedPage(q, labels.bulletin) : null;
  if (unloaded) return unloaded;

  return (
    <div className="page">
      <ComposerHead
        bid={bid}
        b={b}
        title={form.title}
        readOnly={readOnly}
        isLead={isLead}
        dirty={dirty}
        saving={saving}
        onSave={() => void handleSave()}
        onPublish={() => setPublish(true)}
        onDelete={() => setDel(true)}
      />
      <div className="bul-grid">
        <ComposerFields form={form} set={set} readOnly={readOnly} autoFocus={!bid} />
        <ComposerAside
          b={b}
          form={form}
          set={set}
          readOnly={readOnly}
          isLead={isLead}
          workspaces={workspaces}
          wsName={wsName}
        />
      </div>
      {publish && <PublishModal dirty={dirty || !bid} onClose={() => setPublish(false)} onPublish={handlePublish} />}
      {del && bid && (
        <Confirm
          title="Delete this draft?"
          body="This cannot be undone."
          danger
          confirmLabel="Delete"
          onClose={() => setDel(false)}
          onConfirm={() => handleDelete(bid)}
        />
      )}
    </div>
  );
}
