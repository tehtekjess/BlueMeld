import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorText, HTTP_STATUS } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import type { VersionDraft } from "@shared/types";
import { ik } from "../keys";
import { forwardReport } from "../review/data";
import { forwardedText } from "./forwarding";
import type { DraftBusy, VersionEditorState } from "./useVersionEditor";

/** The version check's actions. */
export interface DraftActions {
  /** The write in flight, if any: its button spins, and Save and Forward stay disabled until it ends. */
  busy: DraftBusy | null;
  /** Save, then forward (refused while the check has open items). */
  forward: () => Promise<void>;
  saveNow: () => Promise<void>;
  /** Open the replay preview, saving unsaved edits first so it shows them. */
  previewReplay: () => void;
  /** After an IOC decision: reload the check, saving unsaved edits first so they survive. */
  afterIocDecision: () => void;
}

interface DraftActionsArgs {
  id: string;
  d: VersionDraft;
  ed: VersionEditorState;
  /** Read-only (not the Intel lead): nothing is saved. */
  ro: boolean;
}

/** The writes of the version check page on report `id`. Save and Forward run one at a time, so a save
 * finishing can't re-enable Forward while a forward is in flight. */
export function useDraftActions({ id, d, ed, ro }: DraftActionsArgs): DraftActions {
  const labels = useLabels();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { running: busy, run } = useExclusiveSubmit<DraftBusy>();
  const sendForward = async () => {
    const fresh = await ed.save();
    if (fresh && fresh.blocking > 0) {
      toast("The version check still has open items", { error: true });
      return;
    }
    const res = await forwardReport(id);
    toast(forwardedText(res.version, d, labels.management));
    void qc.invalidateQueries({ queryKey: ik.all });
    qc.removeQueries({ queryKey: ik.versionDraft(id) });
    void navigate(`/t/${id}`);
  };
  const forward = () =>
    run("forward", () =>
      sendForward().catch((e: unknown) => {
        if (!(e instanceof ApiError && e.status === HTTP_STATUS.conflict)) throw e; // run toasts it
        // refused: the check changed on the server, so show why and reload it
        toast(errorText(e), { error: true });
        void ed.draftQ.refetch();
      }),
    );
  const saveNow = () =>
    run("save", async () => {
      await ed.save();
      toast("Saved; version check updated");
    });
  const saveFirst = ed.dirty && !ro;
  const previewReplay = () => {
    if (saveFirst) ed.save().then(() => ed.setReplay(true), toastError);
    else ed.setReplay(true);
  };
  const afterIocDecision = () => {
    if (saveFirst) ed.save().then(() => ed.draftQ.refetch(), toastError);
    else void ed.draftQ.refetch();
  };
  return { busy, forward, saveNow, previewReplay, afterIocDecision };
}
