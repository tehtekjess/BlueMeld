// The header's count of the board's TTP reports; a click opens the TTP reports tab.
import type { ReactElement } from "react";
import { Crosshair } from "lucide-react";
import { plural } from "@shared/format";
import type { TtpCounts } from "@shared/types";

function CountsText({ c }: { c: TtpCounts }): ReactElement {
  if (!c.total) return <span className="muted">no TTP reports</span>;
  const inProgress = c.draft + c.returned;
  return (
    <>
      {plural(c.total, "TTP")}
      {inProgress > 0 && <span className="muted"> · {inProgress} in progress</span>}
      {c.under_review > 0 && <span className="muted"> · {c.under_review} in review</span>}
      {c.accepted > 0 && <span className="muted"> · {c.accepted} accepted</span>}
    </>
  );
}

export function TtpCountsButton({ counts, onClick }: { counts: TtpCounts; onClick: () => void }): ReactElement {
  return (
    <button type="button" className="ttp-counts" onClick={onClick} title="TTP reports from this board">
      <Crosshair size={13} />
      <CountsText c={counts} />
    </button>
  );
}
