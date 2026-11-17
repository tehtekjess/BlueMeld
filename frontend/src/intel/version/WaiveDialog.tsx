import type { ReactElement } from "react";
import { Confirm } from "@shared/ui/Confirm";
import type { DraftGap } from "@shared/types";
import { gapKey } from "./checkItems";
import { waiveCheckItem } from "./data";
import type { VersionEditorState } from "./useVersionEditor";

interface WaiveDialogProps {
  /** The report id. */
  id: string;
  gap: DraftGap;
  ed: VersionEditorState;
}

/** Waive one check item with a reason. A failure stays in the dialog. */
export function WaiveDialog({ id, gap, ed }: WaiveDialogProps): ReactElement {
  const waive = async (reason: string) => {
    // Reading the draft does not store the check, so an item seen for the first time has no
    // id yet: saving stores it (and sends the unsaved edits first).
    let gapId = gap.id;
    if (ed.dirty || !gapId) {
      const fresh = await ed.store();
      gapId = fresh.check.find((g) => g.open && gapKey(g) === gapKey(gap))?.id || null;
      if (!gapId) throw new Error("This item no longer applies; the version check was updated.");
    }
    await waiveCheckItem(id, gapId, reason);
    await ed.draftQ.refetch();
  };
  return (
    <Confirm
      title="Waive this item"
      body={
        <>
          <p>{gap.text}</p>
          <p className="muted small">Waivers are recorded with your name and travel with the version.</p>
        </>
      }
      confirmLabel="Waive"
      requireText="Reason"
      onClose={() => ed.setWaiveGap(null)}
      onConfirm={waive}
    />
  );
}
