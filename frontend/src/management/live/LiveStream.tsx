import { useMemo, useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { CardView } from "@shared/board/CardView";
import type { ManagementInvestigation, TimelineEvent } from "@shared/types";
import { Empty } from "@shared/ui/Empty";
import { Seg } from "@shared/ui/Seg";

/** What a card that is text evidence shows instead of its text. */
const TEXT_WITHHELD = "Evidence text is not shown here; released evidence is on the Evidence tab.";

/** Stands in for the text of a card that is text evidence: the server never sends it here. */
function TextWithheld(): ReactElement {
  return <p className="muted small">{TEXT_WITHHELD}</p>;
}

/** The team's board as a read-only stream, or only the Intel and Management comments. Image and
 * file cards show their evidence once it is released; a card that is text evidence shows no text. */
export function LiveStream({ data }: { data: ManagementInvestigation }): ReactElement {
  const labels = useLabels();
  const [only, setOnly] = useState<"all" | "comments">("all");
  const evMap = useMemo(() => new Map(data.events.map((e) => [e.id, e] as [string, TimelineEvent])), [data.events]);
  const byId = useMemo(() => new Map(data.cards.map((c) => [c.id, c])), [data.cards]);
  const cards = only === "all" ? data.cards : data.cards.filter((c) => c.kind === "management" || c.kind === "intel");
  return (
    <div className="col" style={{ gap: 10 }}>
      <Seg
        value={only}
        onChange={setOnly}
        options={[
          { value: "all", label: "Everything" },
          { value: "comments", label: "Comments and suggestions" },
        ]}
      />
      {cards.length === 0 ? (
        <Empty title={only === "all" ? "Nothing on the board yet" : "No comments yet"} />
      ) : (
        <div className="mg-stream">
          {cards.map((c) => (
            <CardView
              key={c.id}
              card={c}
              labels={labels}
              event={c.event_id ? evMap.get(c.event_id) : null}
              chipsDisabled
              replyTo={c.reply_to_id ? byId.get(c.reply_to_id) : null}
              footer={c.text_withheld ? <TextWithheld /> : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
