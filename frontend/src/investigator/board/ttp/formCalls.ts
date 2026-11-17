// How the TTP form saves: every write is tracked by the drawer (Check and Submit wait for it),
// and refreshes the board.
import { useRef } from "react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { TTPReport } from "@shared/types";
import { useBoardCtx } from "../ctx";
import type { TrackSave } from "./TTPForm";

/** Run a write; on success say `done` (if given) and refresh the board, on failure show why. */
export type FormCall = (fn: () => Promise<unknown>, done?: string | (() => string)) => Promise<void>;

/** One of the report's systems in a systems PUT: a system and its role (or a typed value to find or create). */
export type SystemEntry = Record<string, unknown>;

export interface FormCalls {
  call: FormCall;
  /** PATCH the report's own fields (the caller shows errors: an autosaving field does). */
  patch: (body: Record<string, unknown>) => Promise<void>;
  /** Replace the report's systems with `change(current)`. Changes run one at a time, in order, and each
   * starts from the list the one before it sent, so quick edits (before the board refreshes) all land. */
  systems: (change: (current: SystemEntry[]) => SystemEntry[]) => Promise<void>;
  track: TrackSave;
}

/** The report's systems as a PUT lists them. */
function systemEntries(t: TTPReport): SystemEntry[] {
  return t.systems.map((s) => ({ system_id: s.system_id, role: s.role }));
}

/** The systems writer of `useFormCalls`: a queue of full-list PUTs, each built on the last list sent
 * until the refreshed report replaces it. */
function useSystemsWriter(t: TTPReport, call: FormCall, track: TrackSave): FormCalls["systems"] {
  const latest = useRef(t);
  latest.current = t;
  const sent = useRef<{ from: TTPReport["systems"]; list: SystemEntry[] } | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  return (change) => {
    const run = queue.current.then(() =>
      call(async () => {
        const report = latest.current;
        const current = sent.current?.from === report.systems ? sent.current.list : systemEntries(report);
        const list = change(current);
        await api.put(`/ttp-reports/${report.id}/systems`, { systems: list });
        sent.current = { from: report.systems, list };
      }),
    );
    queue.current = run;
    return track(run); // Check and Submit wait for queued changes too
  };
}

/** The write helpers of the form editing report `t`. */
export function useFormCalls(t: TTPReport, track: TrackSave): FormCalls {
  const b = useBoardCtx();
  const call: FormCall = async (fn, done) => {
    try {
      await track(fn());
      if (done) toast(typeof done === "function" ? done() : done);
      await b.changed();
    } catch (e) {
      toastError(e);
    }
  };
  const patch = (body: Record<string, unknown>): Promise<void> =>
    track(api.patch(`/ttp-reports/${t.id}`, body).then(b.changed));
  const systems = useSystemsWriter(t, call, track);
  return { call, patch, systems, track };
}
