import type { ReactElement } from "react";
import { Crosshair, ExternalLink } from "lucide-react";
import { ago } from "@shared/format";
import type { ChartBoard } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { cx } from "@shared/ui/cx";
import type { ChartCtx } from "../chartCtx";
import { linkRelationLabel, type VGroup } from "../model";
import { BackToOverview } from "./BackToOverview";
import { NotHere } from "./NotHere";
import { Pair } from "./Pair";
import { confidenceBadge, ttpStatusBadge } from "./panelText";
import { QuestionsHere } from "./QuestionsHere";
import { SuggestionCard } from "./SuggestionCard";

/** A board's details: its theory, what connects it, its own IOCs, TTP reports and questions. */
export function BoardPanel({ ctx, id }: { ctx: ChartCtx; id: string }): ReactElement {
  const b = ctx.boards.get(id);
  if (!b) return <NotHere onBack={() => ctx.select(null)} />;
  const group = ctx.data.groups.find((g) => g.board_ids.includes(id));
  const vg = group ? [...ctx.view.groups, ...ctx.view.trimmed.groups].find((g) => g.id === group.id) : null;
  return (
    <>
      <BackToOverview onBack={() => ctx.select(null)} />
      <BoardHeader ctx={ctx} b={b} group={vg ?? null} />
      <BoardTheory b={b} />
      <BoardConnections ctx={ctx} id={id} />
      {b.iocs_here.length > 0 && <BoardIocs b={b} />}
      <BoardTtps b={b} />
      <QuestionsHere ctx={ctx} anchor={`investigation:${id}`} />
    </>
  );
}

function BoardHeader({ ctx, b, group }: { ctx: ChartCtx; b: ChartBoard; group: VGroup | null }): ReactElement {
  return (
    <div className="lc-sec">
      <div className="row-wrap" style={{ gap: 6 }}>
        <span className="mono" style={{ fontWeight: 700 }}>
          #{b.number}
        </span>
        <span className={cx("badge", b.status === "open" && "badge-accent")}>{b.status}</span>
        {group && (
          <button type="button" className="lc-chip" onClick={() => ctx.select({ kind: "group", id: group.id })}>
            {group.campaign ? group.name : "Unnamed group"}
          </button>
        )}
      </div>
      <h2>{b.title}</h2>
      <div className="tiny muted">
        opened {b.opened_by ? `by ${b.opened_by} ` : ""}
        {ago(b.opened_at)}
      </div>
      <div className="row" style={{ gap: 6 }}>
        <Button size="sm" icon={<Crosshair size={13} />} onClick={() => ctx.focus({ kind: "board", id: b.id })}>
          Focus
        </Button>
        <Button size="sm" variant="primary" icon={<ExternalLink size={13} />} onClick={() => ctx.openBoard(b.id)}>
          Open board
        </Button>
      </div>
    </div>
  );
}

function BoardTheory({ b }: { b: ChartBoard }): ReactElement {
  return (
    <div className="lc-sec">
      <h3>
        Theory
        <span className="spacer" />
        {b.confidence && <span className={cx("badge", confidenceBadge(b.confidence))}>{b.confidence} confidence</span>}
      </h3>
      {b.theory ? (
        <div className="lc-theory">{b.theory}</div>
      ) : (
        <div className="small muted">No assessment or hypothesis written yet. Write one on the board.</div>
      )}
      {b.theory_source === "hypothesis" && <div className="tiny muted">From the board's latest hypothesis.</div>}
    </div>
  );
}

function BoardConnections({ ctx, id }: { ctx: ChartCtx; id: string }): ReactElement {
  const edges = ctx.data.edges.filter((e) => e.board === id);
  const links = ctx.data.links.filter((l) => l.from === id || l.to === id);
  const sugg = ctx.data.suggestions.filter((s) => s.investigation_id === id);
  return (
    <div className="lc-sec">
      <h3>What connects it</h3>
      {edges.length || links.length ? (
        <dl className="lc-kv">
          {edges.map((e) => (
            <SharedObservable key={e.observable} ctx={ctx} boardId={id} edge={e} />
          ))}
          {links.map((l) => (
            <LinkedBoard key={l.id} ctx={ctx} boardId={id} link={l} />
          ))}
        </dl>
      ) : (
        <div className="small muted">Nothing connects this board to another yet.</div>
      )}
      {sugg.map((s) => (
        <SuggestionCard key={s.id} ctx={ctx} s={s} />
      ))}
    </div>
  );
}

type ChartEdgeRow = ChartCtx["data"]["edges"][number];
type ChartLinkRow = ChartCtx["data"]["links"][number];

function SharedObservable({
  ctx,
  boardId,
  edge,
}: {
  ctx: ChartCtx;
  boardId: string;
  edge: ChartEdgeRow;
}): ReactElement {
  const others = ctx.data.edges
    .filter((x) => x.observable === edge.observable && x.board !== boardId)
    .map((x) => `#${ctx.boards.get(x.board)?.number}`);
  return (
    <Pair term={edge.role}>
      <button type="button" className="lc-chip" onClick={() => ctx.select({ kind: "observable", id: edge.observable })}>
        {ctx.obs.get(edge.observable)?.value}
      </button>{" "}
      <span className="tiny muted">{others.length ? `also on ${others.join(", ")}` : "only here"}</span>
    </Pair>
  );
}

function LinkedBoard({ ctx, boardId, link }: { ctx: ChartCtx; boardId: string; link: ChartLinkRow }): ReactElement {
  const other = ctx.boards.get(link.from === boardId ? link.to : link.from);
  return (
    <Pair term={linkRelationLabel(link.relation)}>
      <button type="button" className="lc-chip" onClick={() => other && ctx.select({ kind: "board", id: other.id })}>
        #{other?.number}
      </button>{" "}
      <span className="tiny muted">
        {link.by ? `${link.by}: ` : ""}
        {link.note}
      </span>
    </Pair>
  );
}

function BoardIocs({ b }: { b: ChartBoard }): ReactElement {
  return (
    <div className="lc-sec">
      <h3>IOCs only on this board</h3>
      <div className="lc-chips">
        {b.iocs_here.map((o) => (
          <span
            key={o.id}
            className={cx("badge mono", o.ioc === "candidate" ? "badge-warn" : "badge-outline")}
            title={o.ioc === "candidate" ? "IOC candidate" : "IOC"}
          >
            {o.value}
          </span>
        ))}
      </div>
      <div className="tiny muted">They join the chart when another board sees them too.</div>
    </div>
  );
}

function BoardTtps({ b }: { b: ChartBoard }): ReactElement {
  return (
    <div className="lc-sec">
      <h3>TTP reports</h3>
      {b.ttps.length ? (
        b.ttps.map((t) => (
          <div key={t.id} className="row small" style={{ gap: 6 }}>
            <span className="mono" style={{ fontWeight: 700 }}>
              {t.key}
            </span>
            <span className="grow">
              {t.attack_id} {t.technique}
            </span>
            <span className={cx("badge", ttpStatusBadge(t.status))}>{t.status.replace("_", " ")}</span>
          </div>
        ))
      ) : (
        <div className="small muted">None yet.</div>
      )}
    </div>
  );
}
