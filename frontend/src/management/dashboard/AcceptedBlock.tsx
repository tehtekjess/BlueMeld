import { useState, type ReactElement } from "react";
import type { Version } from "@shared/types";
import { VersionLine } from "../VersionLine";

/** Accepted reports shown before "Show all". */
const PREVIEW_COUNT = 3;

interface AcceptedBlockProps {
  versions: Version[];
  showActor?: boolean;
  showTeam?: boolean;
}

/** Accepted reports: the first few, and the rest on request. */
export function AcceptedBlock({
  versions,
  showActor = true,
  showTeam = true,
}: AcceptedBlockProps): ReactElement | null {
  const [showAll, setShowAll] = useState(false);
  if (!versions.length) return null;
  return (
    <div className="mg-block">
      <div className="mg-block-head">
        <span className="section-title">Accepted</span>
        <span className="badge badge-ok">{versions.length}</span>
        <span className="spacer" />
        {versions.length > PREVIEW_COUNT && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowAll((x) => !x)}
            aria-expanded={showAll}
          >
            {showAll ? "Show fewer" : `Show all ${versions.length}`}
          </button>
        )}
      </div>
      <ul className="mg-rows tight">
        {(showAll ? versions : versions.slice(0, PREVIEW_COUNT)).map((v) => (
          <li key={v.id}>
            <VersionLine v={v} showActor={showActor} showTeam={showTeam} compact />
          </li>
        ))}
      </ul>
    </div>
  );
}
