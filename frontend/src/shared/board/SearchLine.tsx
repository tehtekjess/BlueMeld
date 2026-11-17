// Under a query card: the time span it searched, and a link that opens the search.
import type { ReactElement } from "react";
import { Clock, ExternalLink } from "lucide-react";
import { searchOf } from "./checks";
import "./checks.css";

export function SearchLine({ meta }: { meta: Readonly<Record<string, unknown>> }): ReactElement | null {
  const { span, link } = searchOf(meta);
  if (!span && !link) return null;
  return (
    <div className="search-line">
      {span && (
        <span>
          <Clock size={11} /> Searched {span}
        </span>
      )}
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
          <ExternalLink size={11} /> Open the search
        </a>
      )}
    </div>
  );
}
