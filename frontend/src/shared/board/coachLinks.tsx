// What in a coach answer can be opened (SPEC Part 9): a card, event or evidence item it cites by id, and a value
// or TTP report on the board that it names (an address, a host, an account, "BLUE1-T7"). On the investigation board
// each opens the item: the card in the stream, the event or value in the side pane, the report in its drawer.
// Elsewhere (no `CoachLinks`), or for an id or value that isn't on the board, they show as plain text and tags. On a
// team's plan (`PlanWordsContext`), an item of the plan it cites shows as the item's own words, never as an id or a
// number.
import { createContext, useContext, type MouseEvent, type ReactElement, type ReactNode } from "react";

/** Something on the board a coach answer can open. */
export interface CoachRef {
  kind: "card" | "event" | "evidence" | "observable" | "ttp";
  id: string;
}

/** What a coach answer may open on this board, and how to open it. */
export interface CoachLinks {
  /** The ids of the board's cards, events and evidence items. */
  ids: ReadonlySet<string>;
  /** The card an evidence item came from: opening the evidence shows that card. */
  evidenceCards: ReadonlyMap<string, string>;
  /** The board's values (lower-cased) and its TTP reports' keys, each to what it opens. */
  named: ReadonlyMap<string, CoachRef>;
  /** Finds the names in `named` in text (`namedPattern`); null when the board names nothing. */
  pattern: RegExp | null;
  open: (ref: CoachRef) => void;
}

export const CoachLinksContext = createContext<CoachLinks | null>(null);

/** What a coach answer about a team's plan shows for an item of the plan it cites, given the id's prefix (`phy`) and
 * the whole id: the item's own words, or what it was once it has left the plan. */
export type PlanWords = (prefix: string, id: string) => PlanWordsShown;

/** A cited item of a plan as the answer shows it: in a few words, and whole in its tooltip. */
export interface PlanWordsShown {
  text: string;
  title: string;
}

export const PlanWordsContext = createContext<PlanWords | null>(null);

/** The prefixes of the ids of a team's plan's items. */
const PLAN_PREFIXES: ReadonlySet<string> = new Set(["phy", "pqn", "pkn", "req", "prw", "pst"]);

/** What a cited id names, by its prefix: on a board, a card, evidence item or event; on a team's plan, an item of it. */
const CITED: Readonly<Record<string, string>> = {
  crd: "card",
  ev: "evidence",
  evt: "event",
  phy: "hypothesis",
  pqn: "question",
  pkn: "what we know",
  req: "requirement",
  prw: "technical question",
  pst: "query",
};
const CITED_KIND: Readonly<Record<string, CoachRef["kind"]>> = { crd: "card", ev: "evidence", evt: "event" };
/** The end of a cited id that tells it apart on the card (the whole id is its tooltip). */
const CITED_TAIL_CHARS = 6;

/** Names shorter than this ("ip", "a1") would match too much ordinary text to be links. */
const MIN_NAMED_CHARS = 3;

/** A pattern that finds any of `names` as a whole word (an address isn't found inside a longer one, nor a domain
 * inside a longer dotted name: `evil.com` in "evil.com.example.net"; a sentence's closing period may follow), longest
 * first so "WKS-FIN-07" wins over "WKS". */
export function namedPattern(names: Iterable<string>): RegExp | null {
  const escaped = [...names]
    .filter((n) => n.length >= MIN_NAMED_CHARS)
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return escaped.length ? new RegExp(`(?<![\\w.-])(?:${escaped.join("|")})(?![\\w-]|\\.[\\w-])`, "gi") : null;
}

/** A click that opens a ref, without also picking the card it sits on. */
function opener(links: CoachLinks, ref: CoachRef): (e: MouseEvent) => void {
  return (e) => {
    e.stopPropagation();
    links.open(ref);
  };
}

/** What a cited id opens: an evidence item's card when it came from one. */
function citedRef(links: CoachLinks, prefix: string, full: string): CoachRef {
  const card = prefix === "ev" ? links.evidenceCards.get(full) : undefined;
  return card ? { kind: "card", id: card } : { kind: CITED_KIND[prefix] ?? "card", id: full };
}

/** A cited card, evidence item or event: what it is and the end of its id (the whole id on hover); a button that
 * opens it when it is on the board. */
export function Cited({ prefix, id }: { prefix: string; id: string }): ReactElement {
  const links = useContext(CoachLinksContext);
  const words = useContext(PlanWordsContext);
  const full = `${prefix}_${id}`;
  if (words && PLAN_PREFIXES.has(prefix)) {
    const shown = words(prefix, full);
    return (
      <span className="coach-plan-ref" title={shown.title}>
        {shown.text}
      </span>
    );
  }
  const label = `${CITED[prefix] ?? prefix} …${id.slice(-CITED_TAIL_CHARS)}`;
  if (!links?.ids.has(full))
    return (
      <span className="coach-ref" title={full}>
        {label}
      </span>
    );
  return (
    <button
      type="button"
      className="coach-ref linked"
      title={`Show ${full}`}
      onClick={opener(links, citedRef(links, prefix, full))}
    >
      {label}
    </button>
  );
}

/** Inline code: a button that opens it when it is a value or report on the board (three characters or longer, as in
 * the text), or an id on the board. */
export function CodeSpan({ code }: { code: string }): ReactElement {
  const links = useContext(CoachLinksContext);
  const named = code.length >= MIN_NAMED_CHARS ? links?.named.get(code.toLowerCase()) : undefined;
  const ref = named ?? (links?.ids.has(code) ? idRef(links, code) : undefined);
  if (!links || !ref) return <code>{code}</code>;
  return (
    <button type="button" className="coach-named code" title={`Show ${code}`} onClick={opener(links, ref)}>
      {code}
    </button>
  );
}

function idRef(links: CoachLinks, id: string): CoachRef {
  const [prefix = "", rest = ""] = id.split(/_(.*)/s);
  return citedRef(links, prefix, `${prefix}_${rest}`);
}

/** Plain text, with each value or report on the board it names a button that opens it. */
export function Plain({ text }: { text: string }): ReactElement {
  const links = useContext(CoachLinksContext);
  const pattern = links?.pattern;
  if (!links || !pattern) return <>{text}</>;
  const out: ReactNode[] = [];
  let pos = 0;
  // exec on the board's one pattern, from the start: matchAll would copy the pattern (every name on the board) for
  // each piece of text. Every name is three characters or longer, so no match is empty and the loop moves on.
  pattern.lastIndex = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const ref = links.named.get(m[0].toLowerCase());
    if (!ref) continue;
    if (m.index > pos) out.push(text.slice(pos, m.index));
    out.push(
      <button key={m.index} type="button" className="coach-named" title={`Show ${m[0]}`} onClick={opener(links, ref)}>
        {m[0]}
      </button>,
    );
    pos = m.index + m[0].length;
  }
  if (pos < text.length) out.push(text.slice(pos));
  return <>{out}</>;
}
