// The TTP drawer's actions: Check, Submit and Replay, and the saves they (and a move to another step)
// wait for.
import { useEffect, useRef, useState, type RefObject } from "react";
import { api, errorDetail } from "@shared/api";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import { toast, toastError } from "@shared/toast";
import type { Gap, Keyframes } from "@shared/types";
import { useBoardCtx } from "../ctx";
import type { TrackSave } from "./TTPForm";

type DrawerAction = "check" | "submit";

export interface DrawerActions {
  /** The action in flight, if any. Check and Submit run one at a time: the other waits it out. */
  busy: DrawerAction | null;
  /** The gaps the last refused submit named; cleared by a new report or a successful submit. */
  blockers: Gap[] | null;
  /** The replay showing over the drawer, if any. */
  replay: Keyframes | null;
  closeReplay: () => void;
  /** Registers a field save in flight; Check and Submit wait for it. */
  track: TrackSave;
  /** Waits for the field saves in flight (a field that still has the focus saves first): Check and Submit
   * do, and so does a move to another step, so the next step shows what was saved. */
  settle: () => Promise<unknown>;
  check: () => Promise<void>;
  submit: () => Promise<void>;
  openReplay: () => Promise<void>;
}

export interface DrawerActionOptions {
  /** A submit was refused for gaps (the step-by-step report shows them on its last step). */
  onRefused?: () => void;
}

/** The gaps a refused submit names (a 4xx whose detail is `{ gaps }`), or null for any other error. */
function refusalGaps(e: unknown): Gap[] | null {
  const detail = errorDetail(e);
  return detail && Array.isArray(detail.gaps) ? (detail.gaps as Gap[]) : null;
}

/** Field saves still in flight: Check and Submit wait for them, so the server judges what the
 * form shows (a click on High, then Submit at once, used to submit the old value). */
function useSaveTracker(drawer: RefObject<HTMLElement | null>): { track: TrackSave; settle: () => Promise<unknown> } {
  const saves = useRef(new Set<Promise<unknown>>());
  const track = <T>(p: Promise<T>): Promise<T> => {
    const done = (): void => {
      saves.current.delete(p);
    };
    saves.current.add(p);
    p.then(done, done);
    return p;
  };
  const settle = (): Promise<unknown> => {
    // a field still focused (no blur yet, e.g. Enter on Submit) flushes its pending autosave first
    const ae = document.activeElement;
    const typing = ae instanceof HTMLElement && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA");
    if (typing && drawer.current?.contains(ae)) ae.blur();
    return Promise.allSettled([...saves.current]);
  };
  return { track, settle };
}

/** The report's replay over the drawer: opened when it has timed events to show. */
function useReplay(id: string): Pick<DrawerActions, "replay" | "openReplay" | "closeReplay"> {
  const [replay, setReplay] = useState<Keyframes | null>(null);
  const openReplay = async (): Promise<void> => {
    try {
      const kf = await api.get<Keyframes>(`/ttp-reports/${id}/replay`);
      if (!kf.steps.length) {
        toast("No timed events to replay yet");
        return;
      }
      setReplay(kf);
    } catch (e) {
      toastError(e);
    }
  };
  return { replay, openReplay, closeReplay: () => setReplay(null) };
}

/** The actions of the drawer showing report `id` (`drawer` is its element). */
export function useDrawerActions(
  id: string,
  drawer: RefObject<HTMLElement | null>,
  opts: DrawerActionOptions = {},
): DrawerActions {
  const b = useBoardCtx();
  const intel = b.labels.intel_cell || "Intel cell";
  const [blockers, setBlockers] = useState<Gap[] | null>(null);
  // one at a time: a Submit started during a Check (or a second click) does nothing
  const { running: busy, run } = useExclusiveSubmit<DrawerAction>();
  const { replay, openReplay, closeReplay } = useReplay(id);
  const { track, settle } = useSaveTracker(drawer);

  useEffect(() => setBlockers(null), [id]);

  const check = (): Promise<void> =>
    run("check", async () => {
      try {
        await settle();
        await api.post(`/ttp-reports/${id}/check`);
        toast("Checked against the template");
        await b.changed();
      } catch (e) {
        toastError(e);
      }
    });
  const refused = (e: unknown): void => {
    const gaps = refusalGaps(e);
    if (!gaps) {
      toastError(e);
      return;
    }
    setBlockers(gaps);
    void b.changed();
    opts.onRefused?.();
    drawer.current?.querySelector(".tf-gaps")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const submit = (): Promise<void> =>
    run("submit", async () => {
      try {
        await settle();
        await api.post(`/ttp-reports/${id}/submit`);
        setBlockers(null);
        toast(`Submitted to the ${intel}`);
        await b.changed();
      } catch (e) {
        refused(e);
      }
    });
  return { busy, blockers, replay, closeReplay, track, settle, check, submit, openReplay };
}
