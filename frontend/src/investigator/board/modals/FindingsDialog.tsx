// "Add findings": paste what a search or a tool found, review what BlueMeld reads in it, save it all; or, when it
// found nothing, log a check instead.
import { useState, type ReactElement } from "react";
import { api, errorText } from "@shared/api";
import { plural } from "@shared/format";
import { toast } from "@shared/toast";
import type { Card, FindingsPreview, SavedFindings } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { useSubmit, type Submit } from "@shared/ui/useSubmit";
import { Failure } from "./Failure";
import { FindingsFields } from "./FindingsFields";
import {
  EMPTY_FORM,
  findingsBody,
  formReady,
  initialPicks,
  nothingFoundBody,
  nothingReady,
  sourceName,
  type FindingsForm,
  type FindingsPicks,
} from "./findingsDraft";
import { FindingsReview } from "./FindingsReview";

export interface FindingsDialogProps {
  invId: string;
  onClose: () => void;
  /** Refetch the board once the findings are saved, or the check logged. */
  onSaved: () => void;
}

interface Reviewed {
  preview: FindingsPreview;
  picks: FindingsPicks;
}

interface FooterProps {
  form: FindingsForm;
  reviewed: boolean;
  read: Submit<[]>;
  save: Submit<[]>;
  logCheck: Submit<[]>;
  onBack: () => void;
  onClose: () => void;
}

/** The step's buttons: Back and Save to board after the review; Cancel and Log the check when nothing was found;
 * Cancel and Review otherwise. */
function Footer({ form, reviewed, read, save, logCheck, onBack, onClose }: FooterProps): ReactElement {
  if (reviewed)
    return (
      <>
        <Button onClick={onBack} disabled={save.busy}>
          Back
        </Button>
        <Button variant="primary" busy={save.busy} onClick={() => void save.submit()}>
          Save to board
        </Button>
      </>
    );
  const next = form.nothingFound
    ? { ready: nothingReady(form), step: logCheck, label: "Log the check" }
    : { ready: formReady(form), step: read, label: "Review" };
  return (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" busy={next.step.busy} disabled={!next.ready} onClick={() => void next.step.submit()}>
        {next.label}
      </Button>
    </>
  );
}

/** Paste findings, review the values and events BlueMeld reads in them, then save them all at once:
 * the search as a query card (with its span and link), the findings as evidence, the ticked values tagged, the
 * ticked events made. "I found nothing" logs the search as a check instead. A failure keeps everything typed and
 * ticked, and says why. */
export function FindingsDialog({ invId, onClose, onSaved }: FindingsDialogProps): ReactElement {
  const [form, setForm] = useState<FindingsForm>(EMPTY_FORM);
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const failed = (what: string) => (e: unknown) => setFailure(`${what}: ${errorText(e)}`);
  const read = useSubmit(
    async () => {
      setFailure(null);
      const preview = await api.post<FindingsPreview>(`/investigations/${invId}/findings/preview`, {
        text: form.text,
        source: sourceName(form),
      });
      setReviewed({ preview, picks: initialPicks(preview) });
    },
    { ready: formReady(form), onError: failed("Could not read the findings") },
  );
  const save = useSubmit(
    async () => {
      if (!reviewed) return;
      setFailure(null);
      const body = findingsBody(form, reviewed.preview, reviewed.picks);
      const saved = await api.post<SavedFindings>(`/investigations/${invId}/findings`, body);
      toast(
        `Findings saved as evidence: ${plural(saved.observable_ids.length, "value")} tagged, ${plural(saved.event_ids.length, "event")}`,
      );
      onSaved();
      onClose();
    },
    { ready: !!reviewed, onError: failed("Nothing was saved") },
  );
  const logCheck = useSubmit(
    async () => {
      setFailure(null);
      await api.post<Card>(`/investigations/${invId}/checks`, nothingFoundBody(form));
      toast("Logged as a check: nothing found");
      onSaved();
      onClose();
    },
    { ready: nothingReady(form), onError: failed("Nothing was logged") },
  );
  const back = (): void => {
    setFailure(null);
    setReviewed(null);
  };
  const footer = (
    <Footer
      form={form}
      reviewed={!!reviewed}
      read={read}
      save={save}
      logCheck={logCheck}
      onBack={back}
      onClose={onClose}
    />
  );
  return (
    <Modal title="Add findings" onClose={onClose} wide footer={footer}>
      {reviewed ? (
        <FindingsReview
          preview={reviewed.preview}
          caption={form.caption.trim() || reviewed.preview.caption}
          source={sourceName(form)}
          hasQuery={!!form.query.trim()}
          picks={reviewed.picks}
          onPicks={(picks) => setReviewed({ ...reviewed, picks })}
        />
      ) : (
        <FindingsFields form={form} onForm={setForm} onReview={() => void read.submit()} />
      )}
      <Failure text={failure} />
    </Modal>
  );
}
