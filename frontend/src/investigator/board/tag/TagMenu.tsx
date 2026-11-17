// The tag menu: one keyboard-driven gesture to turn selected text into a typed observable on
// the board, plus the follow-ups that only make sense in context (this names a system, import it
// from the COP, make an event at this time, file it into the open TTP draft).
import { useRef, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, qs } from "@shared/api";
import { identifiesSystem } from "@shared/observables/labels";
import type { CopLookupHit } from "@shared/types";
import { QueryFailure } from "@shared/ui/QueryFailure";
import { useSystemPanel } from "../../systems/context";
import type { TagRequest } from "../ctx";
import { buildActionRows } from "./actionRows";
import { IdentifySystemPanel } from "./IdentifySystemPanel";
import { MergeConflictPanel } from "./MergeConflictPanel";
import { footText, type Item, type Row } from "./model";
import { OtherTypePanel } from "./OtherTypePanel";
import { TagMenuHead } from "./TagMenuHead";
import { TagMenuList } from "./TagMenuList";
import { useActiveRowInView, useMenuFocus } from "./useMenuFocus";
import { useMenuKeys, type RowMoves } from "./useMenuKeys";
import { menuStyle, useMenuPlacement } from "./useMenuPlacement";
import { useTagActions, type TagActions } from "./useTagActions";
import { useTagContext, type TagContext } from "./useTagContext";
import { useTypeChoice, type TypeChoice } from "./useTypeChoice";

/** COP lookups are reused for a minute. */
const COP_LOOKUP_STALE_MS = 60_000;

/** The COP systems a value identifies: looked up for a system-identifying type the team can tag. */
function useCopLookup(wsId: string, item: Item | undefined, editable: boolean): UseQueryResult<CopLookupHit[]> {
  const value = item && identifiesSystem(item.type) && editable ? item.value : "";
  return useQuery({
    queryKey: ["cop-lookup", wsId, value],
    queryFn: () => api.get<CopLookupHit[]>(`/workspaces/${wsId}/cop/lookup${qs({ value })}`),
    enabled: !!value,
    staleTime: COP_LOOKUP_STALE_MS,
  });
}

interface BodyProps {
  ctx: TagContext;
  choice: TypeChoice;
  actions: TagActions;
  rows: Row[];
  active: number;
  moves: RowMoves;
}

/** A side panel (another type, the system the value identifies, a merge), or the rows. */
function TagMenuBody({ ctx, choice, actions, rows, active, moves }: BodyProps): ReactElement {
  const systemPanel = useSystemPanel();
  const { item } = choice;
  const back = (): void => actions.setSub(null);
  if (actions.sub === "other")
    return (
      <OtherTypePanel
        text={choice.text}
        confirmedChip={ctx.confirmedChip}
        onAccept={(it) => void actions.accept(it)}
        onBack={back}
      />
    );
  if (actions.sub === "system" && item)
    return (
      <IdentifySystemPanel
        wsId={ctx.b.wsId}
        item={item}
        onIdentify={(sys) => void actions.identify(sys)}
        onNewSystem={() => void actions.newSystem(item)}
        onBack={back}
      />
    );
  const conflict = actions.sub === "conflict" ? actions.conflict : null;
  if (conflict)
    return (
      <MergeConflictPanel
        conflict={conflict}
        busy={actions.busy}
        onMerge={() => void actions.mergeConflict()}
        onOpenOther={() => {
          actions.close();
          systemPanel.open(conflict.other.id);
        }}
        onBack={back}
      />
    );
  return (
    <TagMenuList
      rows={rows}
      typeCount={choice.typeRows.length}
      active={active}
      text={choice.text}
      confirmedChip={ctx.confirmedChip}
      expanded={choice.expanded}
      onHover={choice.setActive}
      onPick={moves.runRow}
    />
  );
}

/** The keys, and whether a new tag will count as an IOC. */
function TagMenuFoot({ ctx, actions }: { ctx: TagContext; actions: TagActions }): ReactElement {
  return (
    <div className="tm-foot faint tiny">
      {footText({ busy: actions.busy, sub: actions.sub, intelDecided: !!ctx.intelDecision })}
      {actions.ioc && !ctx.confirmedChip && (
        <span className="badge badge-warn">
          {ctx.fusion ? `IOC candidate: ${ctx.intelLabel} confirms` : "counts as an IOC"}
        </span>
      )}
    </div>
  );
}

/** Why a lookup the menu reads failed, with Try again: the COP lookup (else no import row reads as "the
 * COP doesn't know it"), and on a tagged chip the board's observables (else its IOC reads as undecided). */
function TagMenuFailures({ ctx, cop }: { ctx: TagContext; cop: UseQueryResult<CopLookupHit[]> }): ReactElement {
  return (
    <>
      <QueryFailure query={cop} errorTitle="Could not look the value up in the COP" />
      {ctx.confirmedChip && (
        <QueryFailure query={ctx.observables} errorTitle="Could not load the board's observables" />
      )}
    </>
  );
}

export interface TagMenuProps {
  req: TagRequest;
  onClose: () => void;
}

export function TagMenu({ req, onClose }: TagMenuProps): ReactElement {
  const ctx = useTagContext(req);
  const choice = useTypeChoice(req, ctx.b.wsId);
  const { item, ts } = choice;
  const cop = useCopLookup(ctx.b.wsId, item, ctx.editable);
  const actions = useTagActions({ req, onClose, ctx, text: choice.text, item, ts });
  const copHits = cop.data ?? [];
  const rows: Row[] = [
    ...choice.typeRows,
    ...buildActionRows({ ctx, actions, item, ts, timeScored: choice.timeScored, copHits }),
  ];
  const active = Math.min(choice.active, Math.max(0, rows.length - 1));
  const cursor = { ...choice, rows, active };
  const { onKeyDown, moves } = useMenuKeys(cursor, actions, { editable: ctx.editable });
  const ref = useRef<HTMLDivElement | null>(null);
  const free = !!req.free;
  useMenuFocus(ref, { free, sub: actions.sub, onClose });
  useActiveRowInView(ref, active);
  const pos = useMenuPlacement(ref, { rect: req.rect, free, fetching: cop.isFetching });
  return createPortal(
    <div
      ref={ref}
      className="tagmenu"
      role="dialog"
      aria-label="Tag as an observable"
      tabIndex={-1}
      style={menuStyle(pos)}
      onKeyDown={onKeyDown}
    >
      <TagMenuHead
        free={free}
        typed={choice.typed}
        onType={choice.type}
        value={ctx.confirmedChip ? ctx.confirmedChip.value : choice.text}
        chip={ctx.chip}
        confirmedChip={ctx.confirmedChip}
      />
      <TagMenuBody ctx={ctx} choice={choice} actions={actions} rows={rows} active={active} moves={moves} />
      <TagMenuFailures ctx={ctx} cop={cop} />
      {ctx.intelDecision && !actions.sub && (
        <div className="tm-note muted tiny" role="note">
          {ctx.intelDecision === "yes" ? "IOC" : "Not an IOC"}: {ctx.intelDecidedText}.
        </div>
      )}
      <TagMenuFoot ctx={ctx} actions={actions} />
    </div>,
    document.body,
  );
}
