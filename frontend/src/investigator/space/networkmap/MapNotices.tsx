import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import type { MapData } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { Term } from "@shared/ui/Term";

/** Search matches the map can't show one by one: they are inside collapsed subnets. */
export interface HiddenMatches {
  count: number;
  /** Expand the subnets they are in (the note goes, so this also moves the focus out of it). */
  onExpand: () => void;
}

function HiddenMatchesNotice({ count, onExpand }: HiddenMatches): ReactElement {
  const one = count === 1;
  return (
    <div className="nmv-hidden-matches callout small" role="status">
      <span>
        {one ? "1 match is inside a collapsed " : `${count.toLocaleString()} matches are inside collapsed `}
        <Term id="subnet">{one ? "subnet" : "subnets"}</Term>
        {one ? "; its summary is marked." : "; their summaries are marked."}
      </span>
      <Button size="sm" variant="ghost" onClick={onExpand}>
        {one ? "Expand it" : "Expand them"}
      </Button>
    </div>
  );
}

/** Notes over the map: it shows only part of a large network, search matches are inside collapsed subnets, or there
 * is nothing on it yet. */
export function MapNotices({
  wsId,
  truncated,
  empty,
  hidden,
}: {
  wsId: string;
  truncated: MapData["truncated"];
  empty: boolean;
  hidden: HiddenMatches;
}): ReactElement {
  return (
    <>
      <div className="nmv-notices">
        {truncated && (
          <div className="nmv-truncated callout callout-warn small" role="status">
            The map shows {truncated.shown.toLocaleString()} of {truncated.total.toLocaleString()} systems: those with
            events or TTP reports first, then the rest of their subnets. Find any system in the{" "}
            <Link to={`/w/${wsId}/environment`}>Environment</Link>.
          </div>
        )}
        {hidden.count > 0 && <HiddenMatchesNotice {...hidden} />}
      </div>
      {empty && (
        <div className="nmv-empty">
          <Empty title="The network map is empty">
            Seed it from the <Link to={`/w/${wsId}/environment`}>Environment</Link> (a systems CSV, a diagram, or a COP
            release), or add events with a source and target and the map fills itself.
          </Empty>
        </div>
      )}
    </>
  );
}
