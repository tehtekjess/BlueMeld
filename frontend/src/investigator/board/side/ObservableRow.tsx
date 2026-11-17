// One observable in the Observables tab: its value, IOC state, mark, evidence, links to other values
// ("resolves to"), and links to other boards.
import { useState, type ReactElement } from "react";
import { Flag, FlagOff, X } from "lucide-react";
import { api } from "@shared/api";
import { OtherBoards } from "@shared/board/OtherBoards";
import { SystemPill } from "@shared/board/SystemPill";
import { cx } from "@shared/ui/cx";
import { useLatestChoice } from "@shared/ui/useLatestSave";
import { useSubmit } from "@shared/ui/useSubmit";
import { IOC_LABEL } from "@shared/format";
import { obsLabel } from "@shared/observables/labels";
import { LinkValueDialog } from "@shared/observables/LinkValueDialog";
import { RelationList } from "@shared/observables/RelationList";
import type { Band, InvestigationObservable } from "@shared/types";
import { useSystemPanel } from "../../systems/context";
import { EvRefs } from "../common/EvRefs";
import { canEdit, useBoardCtx } from "../ctx";
import { isFlagged } from "./observableGroups";

const IOC_CLS: Readonly<Record<string, string>> = {
  yes: "badge-danger",
  candidate: "badge-warn",
  no: "badge-outline",
  unassessed: "",
};

const MARKS = ["observed", "derived", "hypothesized"];

/** Runs a change and refreshes the board, toasting `done` on success and the error on failure; settles
 * once the board has reloaded. */
export type ObservableCall = (fn: () => Promise<unknown>, done?: string) => Promise<void>;

/** What the IOC flag means on this board: a candidate the Intel cell confirms, or an IOC at once. */
export interface IocWording {
  fusion: boolean;
  /** The Intel cell's name on this board. */
  intel: string;
}

interface RowProps {
  o: InvestigationObservable;
  call: ObservableCall;
  /** Flags or unflags the value as an IOC; settles once the board has reloaded. */
  flag: (o: InvestigationObservable, on: boolean) => Promise<void>;
  wording: IocWording;
  /** A change to this value is in flight: its controls wait for it. */
  busy: boolean;
}

function IocBadge({ o, intel }: { o: InvestigationObservable; intel: string }): ReactElement | null {
  if (o.ioc === "unassessed") return null;
  return (
    <span
      className={cx("badge", IOC_CLS[o.ioc])}
      title={o.ioc_note || (o.ioc_by_role === "intel" ? `Set by the ${intel}` : "Flagged by the team")}
    >
      {IOC_LABEL[o.ioc]}
    </span>
  );
}

/** The team's flag or unflag button. Once the Intel cell has said yes or no, only it changes the
 * value's IOC state, and this says so instead. */
function TeamFlag({ o, flag, busy, wording: { fusion, intel } }: Omit<RowProps, "call">): ReactElement {
  if (o.ioc_by_role === "intel" && (o.ioc === "yes" || o.ioc === "no"))
    return (
      <span className="faint tiny" title={`The ${intel} set this IOC decision; ask them to change it`}>
        set by the {intel}
      </span>
    );
  if (isFlagged(o))
    return (
      <button
        type="button"
        className="icon-x"
        disabled={busy}
        onClick={() => void flag(o, false)}
        title="Remove the IOC flag"
        aria-label="Remove the IOC flag"
      >
        <FlagOff size={13} />
      </button>
    );
  const title = fusion
    ? `Flag as an IOC candidate; the ${intel} confirms it`
    : "Flag as an IOC; it counts as one right away";
  return (
    <button
      type="button"
      className="icon-btn"
      disabled={busy}
      onClick={() => void flag(o, true)}
      title={title}
      aria-label="Flag as IOC"
    >
      <Flag size={13} />
    </button>
  );
}

/** The IOC badge, then for the team the flag control and Remove. */
function IocControls({ o, call, flag, wording, busy }: RowProps): ReactElement {
  const b = useBoardCtx();
  const edit = canEdit(b);
  return (
    <>
      <IocBadge o={o} intel={wording.intel} />
      {edit && <TeamFlag o={o} flag={flag} wording={wording} busy={busy} />}
      {edit && (
        <button
          type="button"
          className="icon-x"
          disabled={busy}
          onClick={() =>
            void call(
              () => api.del(`/investigations/${b.invId}/observables/${o.id}`),
              `Removed ${o.value} from this investigation`,
            )
          }
          title="Remove from this investigation"
          aria-label="Remove"
        >
          <X size={12} />
        </button>
      )}
    </>
  );
}

function MarkSelect({ o, call, busy }: Pick<RowProps, "o" | "call" | "busy">): ReactElement {
  const b = useBoardCtx();
  if (!canEdit(b)) return <span className="muted">{o.mark}</span>;
  return <MarkChoice o={o} call={call} busy={busy} />;
}

/** The team's mark select: the pick shows while it saves (not the stored mark until the board reloads). */
function MarkChoice({ o, call, busy }: Pick<RowProps, "o" | "call" | "busy">): ReactElement {
  const b = useBoardCtx();
  const mark = useLatestChoice<string>(o.mark, (v) =>
    call(() => api.patch(`/investigations/${b.invId}/observables/${o.id}`, { mark: v })),
  );
  return (
    <select
      className="select input-sm mark-select"
      value={mark.value}
      disabled={busy}
      onChange={(e) => mark.choose(e.target.value)}
      aria-label="Mark"
    >
      {MARKS.map((m) => (
        <option key={m} value={m}>
          {m}
        </option>
      ))}
    </select>
  );
}

interface MetaProps {
  o: InvestigationObservable;
  call: ObservableCall;
  busy: boolean;
  bands: Map<string, Band>;
  evIndex: Map<string, number>;
  evCard: Map<string, string | null>;
}

/** The mark, evidence, the system it names, other boards, "Link…" to another value, and "common". */
function Meta({ o, call, busy, bands, evIndex, evCard, onLink }: MetaProps & { onLink: () => void }): ReactElement {
  const b = useBoardCtx();
  const systemPanel = useSystemPanel();
  const canCommon = (b.perms.lead || b.perms.intel) && !b.board.archived;
  const system = o.system;
  const openEvidence = (id: string): void => {
    const card = evCard.get(id);
    if (card) b.focusCard(card);
  };
  return (
    <div className="row small wrap obs-meta" style={{ gap: 6 }}>
      <MarkSelect o={o} call={call} busy={busy} />
      <EvRefs ids={o.evidence_ids} index={evIndex} onOpen={openEvidence} />
      {system && (
        <SystemPill
          s={{ label: system.label, band: bands.get(system.id) || "grey" }}
          onClick={() => systemPanel.open(system.id)}
          title={`Names the system ${system.label}`}
        />
      )}
      <OtherBoards
        count={o.other_investigations}
        boards={o.other_boards}
        lead="also on"
        className="badge badge-info"
        to={(other) => `/w/${b.wsId}/i/${other.id}`}
        onGo={b.adjacency.hop}
        goHint="Alt+← comes back"
      />
      {o.common && (
        <span className="badge badge-outline" title="Marked common: ignored for adjacency and overlaps">
          common
        </span>
      )}
      <span className="spacer" />
      {canEdit(b) && (
        <button
          type="button"
          className="linklike tiny"
          disabled={busy}
          onClick={onLink}
          title="Record how this value relates to another, such as the address a domain resolves to"
        >
          Link…
        </button>
      )}
      {canCommon && (
        <button
          type="button"
          className="linklike tiny"
          disabled={busy}
          onClick={() =>
            void call(
              () => api.patch(`/observables/${o.id}`, { common: !o.common }),
              o.common ? "No longer marked common" : "Marked common: it no longer links boards",
            )
          }
        >
          {o.common ? "Not common" : "Mark common"}
        </button>
      )}
    </div>
  );
}

export interface ObservableRowProps extends Omit<RowProps, "busy"> {
  bands: Map<string, Band>;
  evIndex: Map<string, number>;
  evCard: Map<string, string | null>;
}

/** One value, whose changes run one at a time, each until the board has reloaded: a second click before
 * the screen shows the first would send it again. */
export function ObservableRow({ o, call, flag, wording, bands, evIndex, evCard }: ObservableRowProps): ReactElement {
  const b = useBoardCtx();
  const [linking, setLinking] = useState(false);
  const { submit, busy } = useSubmit((change: () => Promise<void>) => change());
  const rowCall: ObservableCall = (fn, done) => submit(() => call(fn, done));
  const rowFlag = (x: InvestigationObservable, on: boolean): Promise<void> => submit(() => flag(x, on));
  return (
    <li className={cx(o.common && "common")} data-observable-id={o.id}>
      <div className="row" style={{ gap: 6, minWidth: 0 }}>
        <span className="obs-type">{obsLabel(o.type, o.subtype)}</span>
        <span className="mono ellipsis grow" title={o.value}>
          {o.value}
        </span>
        <IocControls o={o} call={rowCall} flag={rowFlag} wording={wording} busy={busy} />
      </div>
      <Meta
        o={o}
        call={rowCall}
        busy={busy}
        bands={bands}
        evIndex={evIndex}
        evCard={evCard}
        onLink={() => setLinking(true)}
      />
      <RelationList
        value={o.value}
        relations={o.relations}
        busy={busy}
        onRemove={
          canEdit(b)
            ? (r) => void rowCall(() => api.del(`/observable-relations/${r.id}`), "Removed the link")
            : undefined
        }
      />
      {linking && (
        <LinkValueDialog
          wsId={b.wsId}
          from={o}
          onClose={() => setLinking(false)}
          onLinked={(sentence) => call(() => Promise.resolve(), `Linked: ${sentence}`)}
        />
      )}
    </li>
  );
}
