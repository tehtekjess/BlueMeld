// The tag menu's follow-up actions on the picked type: make an event at this time, say which
// system it identifies (or import one from the COP), file it into the TTP draft, flag it as an
// IOC, or remove it.
import { CalendarPlus, Crosshair, DownloadCloud, Flag, Server, Trash2 } from "lucide-react";
import { api } from "@shared/api";
import { identifiesSystem } from "@shared/observables/labels";
import { storable } from "@shared/observables/classify";
import type { CopLookupHit } from "@shared/types";
import { isFlagged, timestampHint, type ActionRowModel, type Item } from "./model";
import type { TagActions } from "./useTagActions";
import type { TagContext } from "./useTagContext";

/** At most this many COP systems, and this many draft fields, are offered. */
const MAX_OFFERS = 3;

export interface RowInputs {
  ctx: TagContext;
  actions: TagActions;
  /** The type the actions apply to. */
  item: Item | undefined;
  /** The value read as a timestamp, if it is one. */
  ts: string | null;
  /** The classifier thinks the value is a time. */
  timeScored: boolean;
  /** COP systems this value identifies. */
  copHits: CopLookupHit[];
}

function eventRows({ ctx, actions, item, ts, timeScored }: RowInputs): ActionRowModel[] {
  if (!ts || !(timeScored || item?.type === "timestamp") || !ctx.editable) return [];
  return [
    {
      kind: "action",
      key: "event",
      icon: <CalendarPlus size={14} />,
      label: "Make event at this time",
      hint: timestampHint(ts),
      term: "event",
      run: actions.makeEvent,
    },
  ];
}

function copRow(hit: CopLookupHit, it: Item, { ctx, actions }: RowInputs): ActionRowModel {
  return {
    kind: "action",
    key: `cop:${hit.cop_system_id}`,
    icon: <DownloadCloud size={14} />,
    label: (
      <>
        Import <b>{hit.label}</b> from the COP
      </>
    ),
    hint: `release #${hit.release_number}${hit.role ? ` · ${hit.role}` : ""}`,
    term: "cop",
    run: () =>
      void actions.accept(
        it,
        () =>
          api.post(`/workspaces/${ctx.b.wsId}/cop/releases/${hit.release_id}/import`, {
            cop_system_ids: [hit.cop_system_id],
          }),
        `Imported ${hit.label} from the COP`,
      ),
  };
}

function systemRows(inputs: RowInputs): ActionRowModel[] {
  const { ctx, actions, item, copHits } = inputs;
  if (!item || !identifiesSystem(item.type) || !ctx.editable) return [];
  const identifies: ActionRowModel = {
    kind: "action",
    key: "identifies",
    icon: <Server size={14} />,
    label: <>This identifies… a system</>,
    hint: "→",
    term: "system",
    run: () => actions.setSub("system"),
  };
  return [identifies, ...copHits.slice(0, MAX_OFFERS).map((hit) => copRow(hit, item, inputs))];
}

function draftRows({ ctx, actions, item }: RowInputs): ActionRowModel[] {
  const draft = ctx.draft;
  if (!draft || !item || !storable(item.type) || !ctx.editable) return [];
  const fits = draft.fields.filter(
    (f) =>
      f.kind === "observable" &&
      f.count === 0 &&
      (!f.types?.length || f.types.includes(item.type)) &&
      (!f.subtypes?.length || f.subtypes.includes(item.subtype)),
  );
  const file = (fieldKey: string, done: string) => () =>
    void actions.accept(
      item,
      (oid) => api.post(`/ttp-reports/${draft.id}/observables`, { observable_id: oid, field_key: fieldKey }),
      done,
    );
  const fieldRows = fits.slice(0, MAX_OFFERS).map((f): ActionRowModel => ({
    kind: "action",
    key: `ttp:${f.key}`,
    icon: <Crosshair size={14} />,
    label: (
      <>
        Add to draft as <b>{f.label}</b>
      </>
    ),
    hint: draft.key,
    term: "ttp_report",
    run: file(f.key, `Filed under ${f.label} in ${draft.key}`),
  }));
  const supporting: ActionRowModel = {
    kind: "action",
    key: "ttp:",
    icon: <Crosshair size={14} />,
    label: "Add to draft as supporting",
    hint: draft.key,
    term: "ttp_report",
    run: file("", `Added to ${draft.key}`),
  };
  return [...fieldRows, supporting];
}

function iocRows({ ctx, actions, item }: RowInputs): ActionRowModel[] {
  const { confirmedChip, fusion } = ctx;
  if (!ctx.editable || (item && !storable(item.type)) || ctx.intelDecision) return [];
  const on = confirmedChip ? isFlagged(confirmedChip.ioc) : actions.ioc;
  const flagLabel = fusion ? "Flag as IOC candidate" : "Flag as IOC";
  return [
    {
      kind: "action",
      key: "ioc",
      icon: <Flag size={14} />,
      check: on,
      label: confirmedChip && on ? "Remove the IOC flag" : flagLabel,
      hint: "I",
      term: fusion ? "ioc_candidate" : "ioc",
      run: actions.toggleIoc,
    },
  ];
}

function removeRows({ ctx, actions }: RowInputs): ActionRowModel[] {
  if (!ctx.confirmedChip || !ctx.editable) return [];
  return [
    {
      kind: "action",
      key: "remove",
      icon: <Trash2 size={14} />,
      danger: true,
      label: "Remove from this investigation",
      term: "observable",
      run: () => void actions.remove(),
    },
  ];
}

/** The action rows, in the menu's order. */
export function buildActionRows(inputs: RowInputs): ActionRowModel[] {
  return [eventRows, systemRows, draftRows, iocRows, removeRows].flatMap((rows) => rows(inputs));
}
