import type { ReactElement } from "react";
import type { DiffCell, DiffHeads, DiffRow } from "../diff";
import { Tlp } from "./Tlp";

/** What a blank line of a text shows, so it keeps its height. */
const BLANK_LINE = "\u00a0";

/** Changed fields, one row each: the value before (dimmed) beside the value after. */
export function DiffTable({ rows, heads }: { rows: readonly DiffRow[]; heads: DiffHeads }): ReactElement {
  return (
    <div className="table-wrap">
      <table className="table diff-table">
        <thead>
          <tr>
            <th>{heads.label}</th>
            <th>{heads.from}</th>
            <th>{heads.to}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id ?? r.label}>
              <td className="small muted">{r.label}</td>
              <td className="small diff-old">
                <DiffCellView cell={r.from} />
              </td>
              <td className="small">
                <DiffCellView cell={r.to} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DiffCellView({ cell }: { cell: DiffCell }): ReactElement {
  switch (cell.kind) {
    case "text":
      return <>{cell.text}</>;
    case "tlp":
      return <Tlp tlp={cell.tlp} />;
    case "list":
      return (
        <>
          {cell.items.map((x) =>
            cell.change === "add" ? (
              <div key={x} className="diff-add">
                + {x}
              </div>
            ) : (
              <div key={x} className="diff-del">
                − {x}
              </div>
            ),
          )}
        </>
      );
    case "lines":
      return (
        <>
          {cell.lines.map((l) => (
            <div key={l.id} className="small">
              {l.text}
            </div>
          ))}
        </>
      );
    case "marked":
      return <MarkedText cell={cell} />;
  }
}

/** A text line by line, the lines the other side lacks marked as added or removed; a blank line keeps its height. */
function MarkedText({ cell }: { cell: Extract<DiffCell, { kind: "marked" }> }): ReactElement {
  return (
    <div className="diff-text">
      {cell.lines.map((l, i) => (
        // a text's lines never move, so their places key them
        <div key={i}>{l.changed ? <ChangedLine text={l.text} change={cell.change} /> : l.text || BLANK_LINE}</div>
      ))}
    </div>
  );
}

/** A line an edit added (underlined) or removed (struck through), also said in words to a screen reader, so it is
 * not marked by colour alone. */
function ChangedLine({ text, change }: { text: string; change: "add" | "del" }): ReactElement {
  const shown = text || BLANK_LINE;
  return change === "add" ? (
    <ins className="diff-add">
      <span className="sr-only">added: </span>
      {shown}
    </ins>
  ) : (
    <del className="diff-del">
      <span className="sr-only">removed: </span>
      {shown}
    </del>
  );
}
