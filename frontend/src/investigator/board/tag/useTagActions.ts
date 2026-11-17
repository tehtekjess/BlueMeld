// What the tag menu does: tag the value, flag it as an IOC, remove it, make an event at its time,
// or say which system it identifies (merging two systems when it names both).
import { useState } from "react";
import { api } from "@shared/api";
import { storable } from "@shared/observables/classify";
import { obsLabel } from "@shared/observables/labels";
import { toast, toastError } from "@shared/toast";
import { useSystemPanel } from "../../systems/context";
import type { TagRequest } from "../ctx";
import { isFlagged, precisionOf, sameType, type Item, type Sub } from "./model";
import { mergeOffer, restoreFocus, tagItem, type TagSource } from "./tagging";
import type { TagContext } from "./useTagContext";

/** Two systems a value names: the one picked, and the one that already has the value. */
export interface Conflict {
  picked: { id: string; label: string };
  other: { id: string; label: string };
  message: string;
}

type Run = (fn: () => Promise<void>) => Promise<void>;

export interface TagActions {
  busy: boolean;
  /** Flag the value as an IOC when it is tagged (the I key, before tagging). */
  ioc: boolean;
  sub: Sub;
  setSub: (s: Sub) => void;
  conflict: Conflict | null;
  /** Close the menu and give the focus back. */
  close: () => void;
  /** Run one write at a time: errors show as a toast. */
  run: Run;
  /** Tag `it` (or change the chip's type), then `after` with the observable's id; says `done`. */
  accept: (it: Item, after?: (obsId: string) => Promise<unknown>, done?: string) => Promise<void>;
  makeEvent: () => void;
  toggleIoc: () => void;
  identify: (sys: { id: string; label: string }) => Promise<void>;
  mergeConflict: () => Promise<void>;
  /** Remove the chip's observable from the board. */
  remove: () => Promise<void>;
  /** Tag `it`, then create a system it identifies. */
  newSystem: (it: Item) => Promise<void>;
}

function useRunner(): { busy: boolean; run: Run } {
  const [busy, setBusy] = useState(false);
  const run: Run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function flagMessage({ on, fusion, intelLabel }: { on: boolean; fusion: boolean; intelLabel: string }): string {
  if (on) return "IOC flag removed";
  return fusion ? `Flagged as an IOC candidate for the ${intelLabel}` : "Flagged as an IOC";
}

interface Common {
  ctx: TagContext;
  run: Run;
  close: () => void;
}

interface WriteOptions extends Common {
  req: TagRequest;
  text: string;
  makeEvent: () => void;
}

function useTagWrites({ ctx, req, text, run, close, makeEvent }: WriteOptions) {
  const [ioc, setIoc] = useState(false);
  const { b, confirmedChip } = ctx;
  const src: TagSource = { invId: b.invId, req, text, ioc, confirmedChip, card: ctx.card };
  const tag = (it: Item): Promise<string> => tagItem(src, it);
  const accept: TagActions["accept"] = (it, after, done) =>
    run(async () => {
      if (!ctx.editable) {
        toast("The board is read-only right now");
        return;
      }
      if (!storable(it.type)) {
        makeEvent();
        return;
      }
      const unchanged = !!confirmedChip && sameType(confirmedChip, it);
      const id = await tag(it);
      if (after) await after(id);
      if (!unchanged || after) toast(done || `Tagged ${obsLabel(it.type, it.subtype)} ${it.value}`);
      void b.changed();
      close();
    });
  const toggleIoc = (): void => {
    if (ctx.intelDecision) {
      toast(ctx.intelDecidedText);
      return;
    }
    if (!confirmedChip) {
      setIoc((v) => !v);
      return;
    }
    const on = isFlagged(confirmedChip.ioc);
    void run(async () => {
      await api.post(`/observables/${confirmedChip.observable_id}/ioc`, { action: on ? "unflag" : "flag", note: "" });
      toast(flagMessage({ on, fusion: ctx.fusion, intelLabel: ctx.intelLabel }));
      void b.changed();
      close();
    });
  };
  const remove = (): Promise<void> =>
    run(async () => {
      if (!confirmedChip) return;
      await api.del(`/investigations/${b.invId}/observables/${confirmedChip.observable_id}`);
      toast(`Removed ${confirmedChip.value}`);
      void b.changed();
      close();
    });
  return { ioc, tag, accept, toggleIoc, remove };
}

interface StepOptions extends Common {
  item: Item | undefined;
  tag: (it: Item) => Promise<string>;
}

function useSystemSteps({ ctx, item, run, close, tag }: StepOptions) {
  const systemPanel = useSystemPanel();
  const [sub, setSub] = useState<Sub>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const { b } = ctx;
  const identify = (sys: { id: string; label: string }): Promise<void> =>
    run(async () => {
      if (!item) return;
      await tag(item);
      try {
        await api.post(`/systems/${sys.id}/identifiers`, { type: item.type, value: item.value });
      } catch (e) {
        const offer = mergeOffer(e);
        if (!offer) throw e;
        setConflict({ picked: sys, other: offer.system, message: offer.message });
        setSub("conflict");
        void b.changed();
        return;
      }
      toast(`${item.value} now identifies ${sys.label}`);
      void b.changed();
      close();
    });
  const mergeConflict = (): Promise<void> =>
    run(async () => {
      if (!conflict) return;
      await api.post(`/systems/${conflict.picked.id}/merge`, { system_ids: [conflict.other.id] });
      toast(`${conflict.other.label} merged into ${conflict.picked.label} (undo from the system panel)`);
      void b.changed();
      close();
    });
  const newSystem = (it: Item): Promise<void> =>
    run(async () => {
      await tag(it);
      void b.changed();
      close();
      systemPanel.create({ type: it.type, value: it.value });
    });
  return { sub, setSub, conflict, identify, mergeConflict, newSystem };
}

export interface TagActionOptions {
  req: TagRequest;
  onClose: () => void;
  ctx: TagContext;
  /** The value: the selection, or what was typed. */
  text: string;
  /** The type the keyboard picked (the actions apply to it). */
  item: Item | undefined;
  /** The value read as a timestamp, if it is one. */
  ts: string | null;
}

export function useTagActions({ req, onClose, ctx, text, item, ts }: TagActionOptions): TagActions {
  const { busy, run } = useRunner();
  const close = (): void => {
    onClose();
    restoreFocus(req.restore);
  };
  const makeEvent = (): void => {
    close();
    ctx.b.openEvent({ occurred_at: ts, precision: precisionOf(text), card_id: req.cardId || null });
  };
  const writes = useTagWrites({ ctx, req, text, run, close, makeEvent });
  const steps = useSystemSteps({ ctx, item, run, close, tag: writes.tag });
  return { busy, run, close, makeEvent, ...writes, ...steps };
}
