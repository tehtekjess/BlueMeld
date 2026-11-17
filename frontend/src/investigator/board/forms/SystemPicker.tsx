// Pick a system: one of the workspace's, or a typed identifier the server resolves.
import { useMemo, useState, type ReactElement } from "react";
import { X } from "lucide-react";
import { SystemPill } from "@shared/board/SystemPill";
import { classify } from "@shared/observables/classify";
import { isIpRange } from "@shared/observables/normalize";
import { refang } from "@shared/observables/selection";
import { obsLabel } from "@shared/observables/labels";
import { TypedChip } from "@shared/observables/TypedChip";
import { QueryFailure } from "@shared/ui/QueryFailure";
import type { Subnet, System } from "@shared/types";
import { useSubnets, useSystems } from "../../data";
import { Combo, PICKER_MAX_HITS, type PickOption } from "./Combo";
import { ENDPOINT_TYPES, guessTypes, type EndpointValue, type TypeGuess } from "./endpoints";

/** What a typed range gets instead of a "new system" (the server refuses one too). */
export const RANGE_IS_NOT_A_SYSTEM = "A range of addresses is a subnet, not a system: pick the systems in it instead";

/** A subnet offered in place of its systems: picking it adds every one. */
interface SubnetPick {
  subnet: Subnet;
  systems: System[];
}
type Choice = EndpointValue | SubnetPick;

/** A classifier score at or above this means the value is plainly of that type. */
const PLAIN_TYPE_SCORE = 80;
/** Identifiers shown under a system in the list. */
const IDENTIFIERS_SHOWN = 2;

function matchesQuery(x: System, s: string): boolean {
  return x.label.toLowerCase().includes(s) || x.identifiers.some((i) => i.value.toLowerCase().includes(s));
}

function matchesExactly(x: System, s: string): boolean {
  return x.label.toLowerCase() === s || x.identifiers.some((i) => i.value.toLowerCase() === s);
}

function systemOption(x: System): PickOption<Choice> {
  return {
    key: x.id,
    label: <SystemPill s={x} />,
    sub:
      x.identifiers
        .slice(0, IDENTIFIERS_SHOWN)
        .map((i) => i.value)
        .join(", ") || x.kind,
    value: { system_id: x.id, label: x.label, band: x.band },
  };
}

function typedOption(t: TypeGuess, i: number): PickOption<Choice> {
  return {
    key: `typed:${t.type}`,
    label: (
      <span>
        Use <b className="mono">{t.value}</b>{" "}
        {i > 0 && <span className="muted">as {obsLabel(t.type, t.subtype).toLowerCase()}</span>}
      </span>
    ),
    sub: i === 0 ? `${obsLabel(t.type, t.subtype)} · finds or creates the system` : obsLabel(t.type, t.subtype),
    value: { type: t.type, value: t.value, raw: t.raw },
  };
}

/** Whether the typed text is a range of addresses, defanged or not. */
function typedRange(q: string): boolean {
  return isIpRange(refang(q.trim()));
}

/** Subnets matching the query (by name or range) that hold systems not yet picked, each with them. */
function subnetOptions(subnets: Subnet[], list: System[], s: string): PickOption<Choice>[] {
  const range = refang(s);
  return subnets
    .filter((n) => !s || n.name.toLowerCase().includes(s) || n.cidr.toLowerCase().includes(range))
    .map((subnet) => ({ subnet, systems: list.filter((x) => x.subnet_id === subnet.id) }))
    .filter((pick) => pick.systems.length > 0)
    .slice(0, PICKER_MAX_HITS)
    .map((pick) => ({
      key: `subnet:${pick.subnet.id}`,
      label: (
        <span>
          Subnet <b>{pick.subnet.name || pick.subnet.cidr}</b>{" "}
          {pick.subnet.name && <span className="mono muted">{pick.subnet.cidr}</span>}
        </span>
      ),
      sub: `Adds its ${pick.systems.length} system${pick.systems.length === 1 ? "" : "s"}`,
      value: pick,
    }));
}

interface SystemOptionsInput {
  systems: System[];
  subnets: Subnet[] | null;
  q: string;
  allowTyped: boolean;
  exclude: string[];
  types: readonly string[];
}

/** The matching systems, then the matching subnets (when a subnet may be picked), then the typed value
 * (when allowed, not already a system's name, and not a range). */
function systemOptions({ systems, subnets, q, allowTyped, exclude, types }: SystemOptionsInput): PickOption<Choice>[] {
  const s = q.trim().toLowerCase();
  const list = systems.filter((x) => !x.merged_into_id && !exclude.includes(x.id));
  const hits = (s ? list.filter((x) => matchesQuery(x, s)) : list).slice(0, PICKER_MAX_HITS);
  const out = [...hits.map(systemOption), ...(subnets ? subnetOptions(subnets, list, s) : [])];
  if (!allowTyped || !s || typedRange(q) || hits.some((x) => matchesExactly(x, s))) return out;
  // a value that is plainly another kind of identifier (a MAC address typed as an event's
  // source) is not offered under a type it isn't, such as a host name
  const plain = classify(q)[0];
  if (plain && plain.score >= PLAIN_TYPE_SCORE && !types.includes(plain.type)) return out;
  return [...out, ...guessTypes(q, types).map(typedOption)];
}

export interface SystemPickerProps {
  wsId: string;
  value: EndpointValue;
  onChange: (v: EndpointValue) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** Offer the typed value as a new system (when no system matches it exactly). */
  allowTyped?: boolean;
  /** Systems not to offer (already picked). */
  exclude?: string[];
  /** The identifier types a typed value may be. */
  types?: readonly string[];
  /** Offer the workspace's subnets too; picking one passes every system in it not yet picked. */
  onPickSubnet?: (systems: System[]) => void;
}

/** Pick a system: search the workspace's systems, or type an identifier. Once picked, shows the
 * system (or the typed value, whose type can be changed) with a clear button. If the systems fail to
 * load, a typed identifier still works and the failure shows under the box. */
export function SystemPicker({
  wsId,
  value,
  onChange,
  placeholder = "System, hostname, or IP",
  autoFocus,
  allowTyped = true,
  exclude,
  types = ENDPOINT_TYPES,
  onPickSubnet,
}: SystemPickerProps): ReactElement {
  const systems = useSystems(wsId);
  const withSubnets = !!onPickSubnet;
  const subnets = useSubnets(wsId, withSubnets);
  const [q, setQ] = useState("");
  const options = useMemo(
    () =>
      systemOptions({
        systems: systems.data ?? [],
        subnets: withSubnets ? (subnets.data ?? []) : null,
        q,
        allowTyped,
        exclude: exclude ?? [],
        types,
      }),
    [systems.data, subnets.data, withSubnets, q, allowTyped, exclude, types],
  );
  const pick = (v: Choice) => {
    if (v && "subnet" in v) onPickSubnet?.(v.systems);
    else onChange(v);
  };
  if (value) return <PickedEndpoint value={value} types={types} onChange={onChange} />;
  return (
    <>
      <Combo
        options={options}
        onPick={pick}
        placeholder={placeholder}
        autoFocus={autoFocus}
        query={q}
        setQuery={setQ}
        inputClass="mono"
      />
      {allowTyped && typedRange(q) && <RangeHint withSubnets={withSubnets} />}
      <QueryFailure query={systems} errorTitle="Could not load the systems" />
    </>
  );
}

/** The system picked, or the typed value (whose type can be changed), with a clear button. */
function PickedEndpoint({
  value,
  types,
  onChange,
}: {
  value: NonNullable<EndpointValue>;
  types: readonly string[];
  onChange: (v: EndpointValue) => void;
}): ReactElement {
  return (
    <div className="picked">
      {"system_id" in value ? (
        <SystemPill s={value} />
      ) : (
        <TypedChip
          o={{ type: value.type, subtype: null, value: value.value, raw: value.raw }}
          types={[...types]}
          onRetype={(t) => onChange({ type: t.type, value: t.value, raw: t.raw })}
        />
      )}
      <button type="button" className="icon-x" onClick={() => onChange(null)} aria-label="Clear">
        <X size={12} />
      </button>
    </div>
  );
}

/** Why a typed range is not offered as a system, and what to pick instead. */
function RangeHint({ withSubnets }: { withSubnets: boolean }): ReactElement {
  return (
    <div className="muted small" role="status">
      {RANGE_IS_NOT_A_SYSTEM}
      {withSubnets && ", or the subnet above"}.
    </div>
  );
}
