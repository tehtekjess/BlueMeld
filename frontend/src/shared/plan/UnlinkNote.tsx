import type { ReactElement } from "react";
import { useInvestigationNoun } from "./useInvestigationNoun";
import type { LinkPicks } from "./useLinkPicks";

/** What unlinking an investigation and a question does besides, once a checklist of links is to unlink one. */
export function UnlinkNote({ picks }: { picks: LinkPicks }): ReactElement | null {
  const noun = useInvestigationNoun();
  if (picks.change.remove.length === 0) return null;
  const head = noun.a.charAt(0).toUpperCase() + noun.a.slice(1);
  return (
    <p className="plan-meta" role="status">
      {head} that is unlinked no longer works the question&apos;s technical questions, and their results no longer cite
      its cards.
    </p>
  );
}
