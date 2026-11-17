// Pick one of the board's observables, or type a new value.
import { useMemo, useState, type ReactElement } from "react";
import { ObservablePill } from "@shared/board/ObservablePill";
import { obsLabel } from "@shared/observables/labels";
import { QueryFailure } from "@shared/ui/QueryFailure";
import type { InvestigationObservable } from "@shared/types";
import { useObservables } from "../../data";
import { Combo, PICKER_MAX_HITS, type PickOption } from "./Combo";
import { guessTypes, type ObservableValue, type TypeGuess } from "./endpoints";

type Picked = NonNullable<ObservableValue>;

function observableOption(o: InvestigationObservable): PickOption<Picked> {
  return {
    key: o.id,
    label: <ObservablePill o={o} />,
    value: { observable_id: o.id, type: o.type, subtype: o.subtype, value: o.value },
  };
}

function typedOption(t: TypeGuess, i: number): PickOption<Picked> {
  return {
    key: `typed:${t.type}`,
    label: (
      <span>
        Add <b className="mono">{t.value}</b>{" "}
        {i > 0 && <span className="muted">as {obsLabel(t.type, t.subtype).toLowerCase()}</span>}
      </span>
    ),
    sub: obsLabel(t.type, t.subtype) + (i === 0 ? " · click the chip to change" : ""),
    value: t,
  };
}

/** The matching observables, then the typed value when no observable has it exactly. */
function observableOptions(all: InvestigationObservable[], q: string, types?: string[]): PickOption<Picked>[] {
  const s = q.trim().toLowerCase();
  const list = all.filter((o) => !types || types.includes(o.type));
  const hits = (s ? list.filter((o) => o.value.toLowerCase().includes(s)) : list).slice(0, PICKER_MAX_HITS);
  const out = hits.map(observableOption);
  if (!s || hits.some((o) => o.value.toLowerCase() === s)) return out;
  return [...out, ...guessTypes(q, types).map(typedOption)];
}

export interface ObservablePickerProps {
  invId: string;
  /** Only observables (and typed values) of these types. */
  types?: string[];
  onPick: (v: Picked) => void;
  placeholder?: string;
  autoFocus?: boolean;
}

/** Pick one of the board's observables (optionally of some types), or type a new value. If the board's
 * observables fail to load, a typed value still works and the failure shows under the box. */
export function ObservablePicker({
  invId,
  types,
  onPick,
  placeholder = "Search the board's observables or type a value",
  autoFocus,
}: ObservablePickerProps): ReactElement {
  const obs = useObservables(invId);
  const [q, setQ] = useState("");
  const options = useMemo(() => observableOptions(obs.data ?? [], q, types), [obs.data, q, types]);
  return (
    <>
      <Combo
        options={options}
        onPick={onPick}
        placeholder={placeholder}
        autoFocus={autoFocus}
        query={q}
        setQuery={setQ}
        inputClass="mono"
      />
      <QueryFailure query={obs} errorTitle="Could not load the board's observables" />
    </>
  );
}
