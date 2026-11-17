import type { ReactElement } from "react";
import type { ChartBoard } from "@shared/types";
import { cx } from "@shared/ui/cx";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";
import { confidenceBadge } from "./panelText";

/** A group's boards, each with its confidence and theory; new ones since the group was closed are marked. */
export function BoardList({ ctx, g }: { ctx: ChartCtx; g: VGroup }): ReactElement {
  const boards = g.data.board_ids.map((id) => ctx.boards.get(id)).filter((b) => b !== undefined);
  return (
    <div className="lc-sec">
      <h3>Boards</h3>
      {boards.map((b) => (
        <BoardCard
          key={b.id}
          b={b}
          isNew={g.data.new_since_closed.includes(b.id)}
          onOpen={() => ctx.select({ kind: "board", id: b.id })}
        />
      ))}
    </div>
  );
}

function BoardCard({ b, isNew, onOpen }: { b: ChartBoard; isNew: boolean; onOpen: () => void }): ReactElement {
  return (
    <button type="button" className="lc-card" onClick={onOpen}>
      <span className="row" style={{ gap: 6 }}>
        <span className="mono" style={{ fontWeight: 700 }}>
          #{b.number}
        </span>
        <span className="grow small" style={{ fontWeight: 600 }}>
          {b.title}
        </span>
        {b.confidence && <span className={cx("badge", confidenceBadge(b.confidence))}>{b.confidence}</span>}
        {isNew && <span className="badge badge-accent">new</span>}
      </span>
      {b.theory && (
        <span className="tiny muted" style={{ fontStyle: "italic" }}>
          {b.theory}
        </span>
      )}
    </button>
  );
}
