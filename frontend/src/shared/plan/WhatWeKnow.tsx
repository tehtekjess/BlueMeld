import { useState, type ReactElement } from "react";
import { plural } from "../format";
import type { KnownKind, PlanKnown } from "../types";
import { Button } from "../ui/Button";
import { AddLine } from "./bits";
import type { PlanChanges } from "./data";
import { KnownRow } from "./KnownRow";
import { PlanBlock } from "./PlanBlock";

/** The newest items each list shows before Show all. */
const SHOWN = 5;

/** What the team knows, as facts and assumptions side by side. Each list adds at its top, where the newest item
 * shows, and shows its newest five, so the block keeps its size however long the lists grow. */
export function WhatWeKnow({
  facts,
  assumptions,
  changes,
}: {
  facts: readonly PlanKnown[];
  assumptions: readonly PlanKnown[];
  changes: PlanChanges;
}): ReactElement {
  const empty = facts.length === 0 && assumptions.length === 0;
  return (
    <PlanBlock
      id="know"
      title="What we know"
      className="plan-know-block"
      summary={empty ? undefined : `${plural(facts.length, "fact")} · ${plural(assumptions.length, "assumption")}`}
    >
      <div className="plan-know">
        <KnowList kind="fact" items={facts} changes={changes} />
        <KnowList kind="assumption" items={assumptions} changes={changes} />
      </div>
    </PlanBlock>
  );
}

const NONE: Readonly<Record<KnownKind, string>> = {
  fact: "No facts yet. Add what the team has confirmed; its source can follow.",
  assumption: "No assumptions yet. Write down what the team takes for granted, so that it can be tested.",
};

/** The list's items: those still standing first, newest first, then the assumptions ruled out. */
function inOrder(items: readonly PlanKnown[]): PlanKnown[] {
  return [...items.filter((i) => !i.ruled_out), ...items.filter((i) => i.ruled_out)];
}

function KnowList({ kind, items, changes }: { kind: KnownKind; items: readonly PlanKnown[]; changes: PlanChanges }) {
  const [all, setAll] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const ordered = inOrder(items);
  const shown = all ? ordered : ordered.slice(0, SHOWN);
  const title = kind === "fact" ? "Facts" : "Assumptions";
  return (
    <div className="plan-know-col">
      <h3 className="plan-sub">{title}</h3>
      <AddLine
        label={kind === "fact" ? "Add a fact" : "Add an assumption"}
        onAdd={async (text) => setFresh((await changes.addKnown(kind, text)).id)}
      />
      {items.length === 0 ? (
        <p className="plan-none">{NONE[kind]}</p>
      ) : (
        <ul className="plan-know-list" aria-label={title}>
          {shown.map((i) => (
            <KnownRow key={i.id} item={i} changes={changes} fresh={i.id === fresh} />
          ))}
        </ul>
      )}
      {items.length > SHOWN && (
        <Button size="sm" variant="ghost" className="plan-show-all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show the newest five" : `Show all ${items.length}`}
        </Button>
      )}
    </div>
  );
}
