// Search ATT&CK techniques, with rule-based hints for the selection.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { api, qs } from "@shared/api";
import { cx } from "@shared/ui/cx";
import { QueryState, queryFailed, type QueryLike } from "@shared/ui/QueryState";
import { tacticLabel } from "@shared/format";
import type { Technique } from "@shared/types";

/** The pause after typing before the search runs. */
const SEARCH_DEBOUNCE_MS = 180;
/** How long a search's results stay fresh (five minutes): the catalog rarely changes. */
const SEARCH_STALE_MS = 300_000;
/** The most results listed. */
const MAX_RESULTS = 60;

/** A technique the server suggests for the selected events and cards, and why. */
export interface TechniqueHint {
  attack_id: string;
  name: string;
  why: string;
  tactics?: string[];
  has_template: boolean;
}

function hintTechnique(h: TechniqueHint): Technique {
  return {
    attack_id: h.attack_id,
    name: h.name,
    tactics: h.tactics ?? [],
    is_subtechnique: h.attack_id.includes("."),
    parent_id: null,
    gloss: h.why,
  };
}

/** The search's state, as `ListNote` reads it. */
type TechniqueQuery = QueryLike<Technique[]> & { isFetching: boolean };

/** The listed techniques: the search results once there is a query, else the hints. `stale` while the list
 * is not yet the answer for what is typed (the pause before the search, or an earlier search's results
 * shown while the new one loads). */
function useTechniqueList(
  q: string,
  hints: TechniqueHint[] | undefined,
): { query: string; list: Technique[]; search: TechniqueQuery; stale: boolean } {
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(q.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [q]);
  const res = useQuery({
    queryKey: ["technique-search", debounced],
    queryFn: () => api.get<Technique[]>(`/techniques${qs({ q: debounced })}`),
    enabled: debounced.length > 0,
    placeholderData: keepPreviousData,
    staleTime: SEARCH_STALE_MS,
  });
  const list = debounced ? (res.data ?? []).slice(0, MAX_RESULTS) : (hints ?? []).map(hintTechnique);
  return { query: debounced, list, search: res, stale: q.trim() !== debounced || res.isPlaceholderData };
}

/** Under the list with nothing typed: the hints still loading or why they failed, or (with no hints) how
 * to start. */
function StartNote({
  hasHints,
  hintsQuery,
}: {
  hasHints: boolean;
  hintsQuery?: QueryLike<unknown>;
}): ReactElement | null {
  if (hintsQuery && hintsQuery.data === undefined)
    return (
      <QueryState
        query={hintsQuery}
        errorTitle="Could not load the suggested techniques"
        loadingLabel="Loading the suggested techniques…"
      />
    );
  if (hasHints) return null;
  return (
    <div className="muted small" style={{ padding: 8 }}>
      Type to search ATT&CK.
    </div>
  );
}

/** Under the list: why the search failed, no match for the query, or with nothing typed, `StartNote`. */
function ListNote({
  query,
  empty,
  search,
  hasHints,
  hintsQuery,
}: {
  query: string;
  empty: boolean;
  search: TechniqueQuery;
  hasHints: boolean;
  hintsQuery?: QueryLike<unknown>;
}): ReactElement | null {
  if (!query) return <StartNote hasHints={hasHints} hintsQuery={hintsQuery} />;
  if (queryFailed(search)) return <QueryState query={search} errorTitle="Could not search the techniques" />;
  if (!search.isFetching && empty)
    return (
      <div className="muted small" style={{ padding: 8 }}>
        No technique matches “{query}”.
      </div>
    );
  return null;
}

export interface TechniqueSearchProps {
  onPick: (t: Technique) => void;
  /** The ATT&CK id currently chosen, marked in the list. */
  selected?: string | null;
  hints?: TechniqueHint[];
  /** The query the hints come from: until it has data, its spinner, or its error with Try again, stands
   * where the hints go (so a failure doesn't read as "no suggestions"). */
  hintsQuery?: QueryLike<unknown>;
  autoFocus?: boolean;
}

/** Search ATT&CK techniques (GET /techniques?q=), with rule-based hints for the selection. The
 * arrow keys move through the list and Enter picks. */
export function TechniqueSearch({
  onPick,
  selected,
  hints,
  hintsQuery,
  autoFocus,
}: TechniqueSearchProps): ReactElement {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const { query, list, search, stale } = useTechniqueList(q, hints);
  const hasHints = !!hints?.length;
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(".tech-item.active")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    const current = list[active];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(list.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // the list may still be a hint or an earlier search's: Enter picks only from the answer to the text
      if (current && !stale) onPick(current);
    }
  };
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="search-box">
        <Search size={14} />
        <input
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search technique ID or name (T1059, phishing, scheduled task…)"
          autoFocus={autoFocus}
          onKeyDown={handleKeyDown}
        />
      </div>
      {!query && hasHints && <div className="section-title">Suggested from the selection</div>}
      <div className="tech-list" ref={listRef}>
        {list.map((x, i) => (
          <button
            key={x.attack_id}
            type="button"
            className={cx("tech-item", selected === x.attack_id && "sel", i === active && "active")}
            onClick={() => onPick(x)}
          >
            <span className="mono">{x.attack_id}</span>
            <span className="grow">
              {x.name}
              {x.gloss && <span className="faint small"> · {x.gloss}</span>}
            </span>
            <span className="faint tiny">{x.tactics.map(tacticLabel).join(", ")}</span>
          </button>
        ))}
        <ListNote query={query} empty={list.length === 0} search={search} hasHints={hasHints} hintsQuery={hintsQuery} />
      </div>
    </div>
  );
}
