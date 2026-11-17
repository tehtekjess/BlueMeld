// A system card in the stream: a one-line notice (returned, deconfliction, action, merge).
import type { ReactElement, ReactNode } from "react";
import { AlertTriangle, GitMerge } from "lucide-react";
import type { Card } from "../types";
import { ago, fmtTime } from "../format";
import { cx } from "../ui/cx";
import { metaStrings } from "./cardMeta";

const SYSTEM_CLASS: Readonly<Record<string, string>> = {
  returned: "sys-returned",
  deconfliction: "sys-deconf",
  action_request: "sys-action",
  merge: "sys-merge",
};

/** The text's first paragraph is the notice; the rest is detail. */
const PARAGRAPH = "\n\n";

function SystemIcon({ type }: { type: unknown }): ReactElement {
  if (type === "merge") return <GitMerge size={13} />;
  if (type === "deconfliction") return <AlertTriangle size={13} />;
  return <span className="sys-dot" />;
}

export interface SystemCardProps {
  card: Card;
  actions?: ReactNode;
}

export function SystemCard({ card, actions }: SystemCardProps): ReactElement {
  const t = card.meta.type;
  const [notice, ...more] = card.body.split(PARAGRAPH);
  const questions = metaStrings(card.meta, "questions");
  return (
    <div className={cx("sysline", (typeof t === "string" && SYSTEM_CLASS[t]) || "")} data-card-id={card.id}>
      <SystemIcon type={t} />
      <div className="grow">
        <span className="sys-text">{notice}</span>
        {more.length > 0 && <div className="sys-more">{more.join(PARAGRAPH)}</div>}
        {questions.length > 0 && (
          <ol className="sys-questions">
            {questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ol>
        )}
      </div>
      {actions}
      <time className="faint tiny nowrap" title={fmtTime(card.created_at, { seconds: true })}>
        {ago(card.created_at)}
      </time>
    </div>
  );
}
