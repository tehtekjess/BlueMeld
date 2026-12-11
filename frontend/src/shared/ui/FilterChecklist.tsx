import { useId, useState, type ReactElement } from "react";
import { useEscapeLayer } from "./escapeLayer";

/** A list longer than this gets a box that filters it, and shows first what was ticked when it opened. */
const LONG = 7;

/** The headings over what was ticked when the list opened, and over the rest when they have no heading of their own. */
const CHOSEN = "Chosen";
const OTHERS = "Others";

export interface ChecklistItem {
  id: string;
  label: string;
  /** The heading it sits under, such as its tactic. */
  group?: string;
  /** A line under it. */
  hint?: string;
}

export interface FilterChecklistProps {
  /** What the list is for; it names the group. */
  legend: string;
  items: readonly ChecklistItem[];
  /** The ids ticked. */
  chosen: ReadonlySet<string>;
  onChange: (next: ReadonlySet<string>) => void;
  /** What the filter box finds, as its placeholder: "Find a requirement". */
  find: string;
  /** What to say when there are no items at all. */
  none: string;
  /** Read the legend out but don't show it, where a heading above already says it. */
  legendHidden?: boolean;
  /** Choose one of them, in place of any number. */
  one?: boolean;
}

/** Items to tick in a box of a set height, grouped under headings, with a filter once the list is long: twenty items
 * or a hundred take the same room as eight. In a long list, what was ticked when it opened comes first, under Chosen,
 * and stays there while it is changed, so nothing jumps. With `one`, they are choices of which one is made, each in its
 * own place. */
export function FilterChecklist(props: FilterChecklistProps): ReactElement {
  const { legend, items, chosen, onChange, find, none, legendHidden, one } = props;
  const [query, setQuery] = useState("");
  const [pinned] = useState(() => new Set(items.length > LONG && !one ? chosen : []));
  const legendId = useId();
  const radioName = useId();
  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => `${i.label} ${i.hint ?? ""}`.toLowerCase().includes(q)) : items;
  const flip = (id: string): void => {
    const next = new Set(one ? [] : chosen);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  };
  // a group rather than a fieldset, which won't let a list in it give up height to fit a dialog
  return (
    <div className="checklist" role={one ? "radiogroup" : "group"} aria-labelledby={legendId}>
      <div className="checklist-legend">
        <span id={legendId} className={legendHidden ? "sr-only" : "label"}>
          {legend}
        </span>
        {!one && <span className="checklist-note">{chosenOf(items, chosen)}</span>}
        {q && <span className="checklist-note">{`${shown.length} of ${items.length} shown`}</span>}
      </div>
      <div className="checklist-frame">
        {items.length > LONG && <FindBox find={find} query={query} onQuery={setQuery} />}
        <div className="checklist-box">
          {shown.length === 0 && (
            <p className="checklist-none">{items.length ? `Nothing matches “${query.trim()}”.` : none}</p>
          )}
          {groupsOf(shown, q ? new Set() : pinned).map(([heading, list]) => (
            <ItemGroup
              key={heading}
              heading={heading}
              items={list}
              chosen={chosen}
              radioName={one ? radioName : undefined}
              onFlip={flip}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function chosenOf(items: readonly ChecklistItem[], chosen: ReadonlySet<string>): string {
  const ticked = items.filter((i) => chosen.has(i.id)).length;
  return ticked ? `${ticked} of ${items.length} chosen` : "None chosen";
}

interface FindBoxProps {
  find: string;
  query: string;
  onQuery: (q: string) => void;
}

/** The filter over a long list. Escape empties it first, and only then closes the dialog the list is in. */
function FindBox({ find, query, onQuery }: FindBoxProps): ReactElement {
  const [focused, setFocused] = useState(false);
  useEscapeLayer(() => onQuery(""), focused && query !== "");
  return (
    <input
      className="checklist-find"
      type="search"
      placeholder={find}
      aria-label={find}
      value={query}
      onChange={(e) => onQuery(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    />
  );
}

interface ItemGroupProps {
  /** Empty for a list with no headings. */
  heading: string;
  items: readonly ChecklistItem[];
  chosen: ReadonlySet<string>;
  /** The name the choices share when one is chosen of them all; none for checkboxes. */
  radioName: string | undefined;
  onFlip: (id: string) => void;
}

/** The items under one heading, each a checkbox (or a choice of one); the whole line ticks it. */
function ItemGroup({ heading, items, chosen, radioName, onFlip }: ItemGroupProps): ReactElement {
  const id = useId();
  return (
    <div role={heading ? "group" : undefined} aria-labelledby={heading ? id : undefined}>
      {heading && (
        <div className="checklist-heading" id={id}>
          {heading}
        </div>
      )}
      {items.map((i) => (
        <label key={i.id} className="checklist-item">
          <input
            type={radioName ? "radio" : "checkbox"}
            name={radioName}
            checked={chosen.has(i.id)}
            onChange={() => onFlip(i.id)}
          />
          <span className="checklist-text">
            <span>{i.label}</span>
            {i.hint && <span className="checklist-note">{i.hint}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

/** The items under their headings: those pinned first under Chosen, then the rest in the order their headings first
 * appear. */
function groupsOf(items: readonly ChecklistItem[], pinned: ReadonlySet<string>): [string, ChecklistItem[]][] {
  const out = new Map<string, ChecklistItem[]>();
  const first = items.filter((i) => pinned.has(i.id));
  if (first.length) out.set(CHOSEN, first);
  const rest = first.length ? OTHERS : "";
  for (const i of items) {
    if (pinned.has(i.id)) continue;
    const key = i.group ?? rest;
    out.set(key, [...(out.get(key) ?? []), i]);
  }
  return [...out.entries()];
}
