// The Summary tab's links to other investigations.
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { Link2, X } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Section } from "@shared/ui/Section";
import { useSubmit } from "@shared/ui/useSubmit";
import type { BoardHeader } from "@shared/types";
import { useBoardCtx } from "../ctx";

type BoardLink = BoardHeader["links"][number];

function LinkRow({ l }: { l: BoardLink }): ReactElement {
  const b = useBoardCtx();
  const removable = b.perms.team && !b.board.archived && l.direction === "out" && l.relation !== "duplicate_of";
  const remove = useSubmit(async () => {
    await api.del(`/links/${l.id}`);
    await b.changed();
  });
  return (
    <li className="row" style={{ gap: 6 }}>
      <span className="badge badge-outline">{l.relation.replace(/_/g, " ")}</span>
      {l.other.id ? (
        <Link to={`/w/${l.other.workspace_id || b.wsId}/i/${l.other.id}`} className="ellipsis">
          #{l.other.number} {l.other.title}
        </Link>
      ) : (
        <span className="muted">{l.other.title}</span>
      )}
      <span className="spacer" />
      {removable && (
        <button
          className="icon-x"
          aria-label="Remove the link"
          title="Remove the link"
          disabled={remove.busy}
          onClick={() => void remove.submit()}
        >
          <X size={12} />
        </button>
      )}
    </li>
  );
}

export interface LinksSectionProps {
  /** Link another investigation. */
  onLink: () => void;
}

export function LinksSection({ onLink }: LinksSectionProps): ReactElement {
  const b = useBoardCtx();
  const links = b.board.links;
  return (
    <Section
      title="Links"
      count={links.length}
      actions={
        b.perms.can_link && (
          <Button size="sm" variant="ghost" icon={<Link2 size={13} />} onClick={onLink}>
            Link
          </Button>
        )
      }
    >
      {links.length ? (
        <ul className="plain-list compact">
          {links.map((l) => (
            <LinkRow key={l.id} l={l} />
          ))}
        </ul>
      ) : (
        <p className="rsec-prompt">
          Boards that share systems or observables show under Adjacent (N); link the ones that belong together.
        </p>
      )}
    </Section>
  );
}
