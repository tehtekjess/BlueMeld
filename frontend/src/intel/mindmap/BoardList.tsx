import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import type { MindMapBoard } from "./model";

interface BoardListProps {
  boards: readonly MindMapBoard[];
}

/** Boards on a team's mind map, each a link to its reader, with the links people set to the team's other boards. */
export function BoardList({ boards }: BoardListProps): ReactElement {
  return (
    <ul className="plain-list">
      {boards.map(({ board, links }) => (
        <li key={board.id} className="mm-board">
          <div className="row-wrap">
            <Link to={`/b/${board.id}`} className="board-link">
              #{board.number} {board.title}
            </Link>
            {board.status === "closed" && <span className="badge">closed</span>}
          </div>
          {links.map((l) => (
            <div key={l.id} className="small muted">
              {l.relation}{" "}
              <Link to={`/b/${l.other.id}`} title={l.other.title}>
                #{l.other.number}
              </Link>
              {l.note && `: ${l.note}`}
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}
