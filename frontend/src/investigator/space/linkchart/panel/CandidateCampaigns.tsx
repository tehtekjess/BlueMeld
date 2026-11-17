// The Overview's candidate campaigns: one card per connected group, the most recently active first
// (or the largest), with unnamed pairs of boards tucked under a button so a big chart's list stays
// short.

import { useState, type ReactElement } from "react";
import { ago, plural } from "@shared/format";
import type { ChartBoard } from "@shared/types";
import { Seg } from "@shared/ui/Seg";
import type { ChartCtx } from "../chartCtx";
import type { ChartView, VGroup } from "../model";

type Order = "recent" | "size";

const ORDERS: { value: Order; label: string }[] = [
  { value: "recent", label: "Latest activity" },
  { value: "size", label: "Most boards" },
];

/** A pair of boards nobody has named: listed only on request. */
const PAIR_BOARDS = 2;

function isPair(g: VGroup): boolean {
  return !g.campaign && g.boards <= PAIR_BOARDS;
}

/** The latest activity on any of the group's boards (an ISO time), or "" when none is known. */
function lastActive(g: VGroup, boards: ReadonlyMap<string, ChartBoard>): string {
  let last = "";
  for (const id of g.data.board_ids) {
    const at = boards.get(id)?.last_activity_at ?? "";
    if (at > last) last = at;
  }
  return last;
}

/** The groups in `order`: the most recently active first, or the most boards first (then the most recent). */
function sorted(groups: readonly VGroup[], order: Order, boards: ReadonlyMap<string, ChartBoard>): VGroup[] {
  const recent = (a: VGroup, b: VGroup): number => lastActive(b, boards).localeCompare(lastActive(a, boards));
  return [...groups].sort((a, b) => (order === "size" ? b.boards - a.boards || recent(a, b) : recent(a, b)));
}

export function CandidateCampaigns({ ctx }: { ctx: ChartCtx }): ReactElement {
  const { view } = ctx;
  const [order, setOrder] = useState<Order>("recent");
  const [showPairs, setShowPairs] = useState(false);
  const all = sorted(
    [...view.groups, ...view.trimmed.groups.filter((g) => !view.groups.includes(g))],
    order,
    ctx.boards,
  );
  const pairs = all.filter(isPair);
  const card = (g: VGroup): ReactElement => (
    <GroupCard
      key={g.id}
      g={g}
      active={lastActive(g, ctx.boards)}
      onOpen={() => ctx.select({ kind: "group", id: g.id })}
    />
  );
  return (
    <div className="lc-sec">
      <h3>Candidate campaigns</h3>
      {all.length > 1 && <Seg<Order> value={order} onChange={setOrder} options={ORDERS} />}
      {all.length === 0 && (
        <div className="small muted">
          No boards are connected yet. Boards connect when they share an observable, or when someone links them.
        </div>
      )}
      {all.filter((g) => !isPair(g)).map(card)}
      {pairs.length > 0 && (
        <button type="button" className="lc-back" aria-expanded={showPairs} onClick={() => setShowPairs(!showPairs)}>
          {showPairs ? "Hide the pairs" : `Show ${plural(pairs.length, "unnamed pair")} of boards`}
        </button>
      )}
      {showPairs && pairs.map(card)}
      {(view.trimmed.boards.length > 0 || view.trimmed.groups.length > 0) && (
        <TrimmedNote trimmed={view.trimmed} onShowEverything={ctx.showEverything} />
      )}
    </div>
  );
}

function GroupCard({ g, active, onOpen }: { g: VGroup; active: string; onOpen: () => void }): ReactElement {
  return (
    <button type="button" className="lc-card" onClick={onOpen}>
      <div className="row" style={{ gap: 6 }}>
        <b className="grow">{g.campaign ? g.name : "Unnamed group"}</b>
        {g.campaign && <span className="badge">{g.campaign.confidence}</span>}
        {g.closed && <span className="badge badge-outline">closed</span>}
      </div>
      <div className="small muted">
        {g.campaign?.threat_actor ? `${g.campaign.threat_actor.name}? · ` : ""}
        {plural(g.boards, "board")}
        {active ? ` · active ${ago(active)}` : ""}
        {g.questions.open ? ` · ${plural(g.questions.open, "open question")}` : ""}
        {!g.campaign ? " · name it to write a theory" : ""}
      </div>
    </button>
  );
}

/** "Left out of the working set: 1 closed campaign and 2 closed boards that link to nothing (#4, #7)." */
function trimmedText(trimmed: ChartView["trimmed"]): string {
  const { groups, boards } = trimmed;
  const numbers = boards.map((b) => `#${b.number}`).join(", ");
  return [
    groups.length ? plural(groups.length, "closed campaign") : "",
    boards.length ? `${plural(boards.length, "closed board")} that link to nothing (${numbers})` : "",
  ]
    .filter(Boolean)
    .join(" and ");
}

function TrimmedNote({
  trimmed,
  onShowEverything,
}: {
  trimmed: ChartView["trimmed"];
  onShowEverything: () => void;
}): ReactElement {
  return (
    <div className="small muted">
      Left out of the working set: {trimmedText(trimmed)}.{" "}
      <button type="button" className="lc-back" onClick={onShowEverything}>
        Show everything
      </button>
    </div>
  );
}
