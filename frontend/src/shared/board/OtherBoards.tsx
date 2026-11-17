// "also on 3 other boards": the other boards that have a value. One board is a link to it; several open a
// menu of links, ending in "and N more" when the list stops short of the count.
import type { MouseEvent, ReactElement } from "react";
import { Link } from "react-router-dom";
import { plural } from "../format";
import type { InvestigationObservable } from "../types";
import { cx } from "../ui/cx";
import { Menu } from "../ui/Menu";

/** Another board that has the value, with its status. */
export type OtherBoardRef = InvestigationObservable["other_boards"][number];

export interface OtherBoardsProps {
  /** How many other boards have the value; `boards` names the first of them, so it may be shorter. */
  count: number;
  boards: readonly OtherBoardRef[];
  /** The words before the count, such as "also on". */
  lead: string;
  /** The class of the link or of the menu's button. */
  className?: string;
  /** The route to a board. */
  to: (b: OtherBoardRef) => string;
  /** Goes to a board on a plain click instead of following its link (the board's hop); a click with a
   * modifier key still opens the link the browser's way, in a new tab or window. */
  onGo?: (b: OtherBoardRef) => void;
  /** Said after "Open #n title" in a link's tooltip, such as "Alt+← comes back". */
  goHint?: string;
  /** Where "and N more: {label}" leads; without it, the line is plain text. */
  more?: { label: string; onClick: () => void };
}

const boardName = (b: OtherBoardRef): string => `#${b.number} ${b.title}`;

const goTitle = (p: OtherBoardsProps, b: OtherBoardRef): string =>
  `Open ${boardName(b)}${p.goHint ? `; ${p.goHint}` : ""}`;

/** A left click without a modifier key, which the app handles itself. */
function isPlainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
}

/** The click on board `b`'s link: `before` runs first (it closes the menu), then a plain click goes by `onGo`. */
function goTo(p: OtherBoardsProps, b: OtherBoardRef, before?: () => void): (e: MouseEvent) => void {
  return (e) => {
    before?.();
    if (!p.onGo || !isPlainClick(e)) return;
    e.preventDefault();
    p.onGo(b);
  };
}

function MoreLine({ rest, more, close }: { rest: number; more: OtherBoardsProps["more"]; close: () => void }) {
  const text = `and ${rest} more`;
  if (!more) return <div className="other-boards-more">{text}</div>;
  return (
    <button
      type="button"
      onClick={() => {
        close();
        more.onClick();
      }}
    >
      {text}: {more.label}
    </button>
  );
}

/** The menu of boards: each a link with its number, title and status, then "and N more". It opens fixed to the
 * window: the value sits in a pane or a table that scrolls, which would clip it. */
function BoardMenu({ p, text }: { p: OtherBoardsProps; text: string }): ReactElement {
  const rest = p.count - p.boards.length;
  return (
    <Menu
      placement="fixed"
      trigger={(open, isOpen) => (
        <button
          type="button"
          className={cx(p.className, "other-boards-link")}
          onClick={open}
          aria-expanded={isOpen}
          aria-label={`${text}: choose one to open`}
        >
          {text}
        </button>
      )}
    >
      {(close) => (
        <div className="other-boards">
          {p.boards.map((b) => (
            <Link key={b.id} to={p.to(b)} onClick={goTo(p, b, close)} title={goTitle(p, b)}>
              <span className="mono muted">#{b.number}</span>
              <span className="grow ellipsis">{b.title}</span>
              <span className="badge badge-outline">{b.status}</span>
            </Link>
          ))}
          {rest > 0 && <MoreLine rest={rest} more={p.more} close={close} />}
        </div>
      )}
    </Menu>
  );
}

/** The other boards that have a value (none: nothing). Keyboard users reach the menu's links with Tab. */
export function OtherBoards(p: OtherBoardsProps): ReactElement | null {
  if (p.count < 1) return null;
  const text = `${p.lead} ${plural(p.count, "other board")}`;
  const [first] = p.boards;
  if (!first) return <span className={p.className}>{text}</span>;
  if (p.count > 1) return <BoardMenu p={p} text={text} />;
  return (
    <Link
      to={p.to(first)}
      className={cx(p.className, "other-boards-link")}
      onClick={goTo(p, first)}
      aria-label={`${text}: open ${boardName(first)}`}
      title={goTitle(p, first)}
    >
      {text}
    </Link>
  );
}
