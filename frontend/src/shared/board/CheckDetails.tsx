// A check card's details under its text: what came of it, where it looked, why it couldn't be run, and its query.
import type { ReactElement } from "react";
import type { Card } from "../types";
import { checkMeta, checkWhere } from "./checks";
import { CheckOutcomeBadge } from "./CheckOutcomeBadge";
import "./checks.css";

export function CheckDetails({ card }: { card: Card }): ReactElement | null {
  const check = checkMeta(card);
  if (!check) return null;
  const where = checkWhere(check);
  return (
    <div className="check-details">
      <div className="check-line">
        <CheckOutcomeBadge check={check} />
        {where && <span className="muted small">{where}</span>}
      </div>
      {check.reason_text && <p className="check-reason small">{check.reason_text}</p>}
      {check.query && <pre className="card-pre">{check.query}</pre>}
    </div>
  );
}
