import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import { useSubmit } from "@shared/ui/useSubmit";
import { ik } from "../keys";
import type { Proposal } from "./proposal";

interface AcceptResult {
  systems_created: number;
  subnets: number;
  links: number;
}

const plural = (n: number) => (n === 1 ? "" : "s");

interface ProposalDecisionOptions {
  uploadId: string;
  /** The upload was accepted or discarded. */
  onFinished: () => void;
  /** Accepting failed (the error is shown); reload the upload. */
  onAcceptFailed: () => void;
}

/** Which decision is running, if any. */
export type DecisionBusy = "" | "accept" | "discard";

/** Accept the edited proposal into the COP, or discard it, and which of the two is running. While one
 * runs, the other can't start: their buttons are disabled for `busy`, and an accept is ignored. */
export interface ProposalDecision {
  busy: DecisionBusy;
  accept: (edit: Proposal) => Promise<void>;
  /** Rejects on failure, so the confirm dialog shows the error. */
  discard: () => Promise<void>;
}

/** The running decision: its own flag each, so one finishing never clears the other's. */
function busyOf(accepting: boolean, discarding: boolean): DecisionBusy {
  if (accepting) return "accept";
  return discarding ? "discard" : "";
}

/** The decision on a diagram proposal (POST …/proposal/accept | …/proposal/discard). */
export function useProposalDecision({
  uploadId,
  onFinished,
  onAcceptFailed,
}: ProposalDecisionOptions): ProposalDecision {
  const qc = useQueryClient();
  const [discarding, setDiscarding] = useState(false);
  const accepting = useSubmit(
    async (edit: Proposal) => {
      const r = await api.post<AcceptResult>(`/environment/uploads/${uploadId}/proposal/accept`, { proposal: edit });
      toast(
        `Accepted into the COP: ${r.systems_created} new system${plural(r.systems_created)}, ${r.subnets} subnet${plural(r.subnets)}, ${r.links} link${plural(r.links)}`,
      );
      void qc.invalidateQueries({ queryKey: ik.cop });
      onFinished();
    },
    {
      ready: !discarding,
      onError: (e) => {
        toastError(e);
        onAcceptFailed();
      },
    },
  );
  const discard = async () => {
    setDiscarding(true);
    try {
      await api.post(`/environment/uploads/${uploadId}/proposal/discard`); // a failure stays in the confirm dialog
      toast("Proposal discarded");
      void qc.invalidateQueries({ queryKey: ik.copUpload(uploadId) });
      onFinished();
    } finally {
      setDiscarding(false);
    }
  };
  return { busy: busyOf(accepting.busy, discarding), accept: accepting.submit, discard };
}
