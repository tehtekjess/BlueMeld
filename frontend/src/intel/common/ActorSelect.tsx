import type { ReactElement } from "react";
import { useFieldLabelId } from "@shared/ui/Field";
import { QueryState } from "@shared/ui/QueryState";
import type { ThreatActor } from "@shared/types";
import { useActors } from "./hooks";

/** Aliases shown after an actor's name. */
const ALIASES_SHOWN = 2;

interface ActorSelectProps {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  includeProposed?: boolean;
  /** An actor id to leave out (the one being merged or moved from). */
  exclude?: string;
  /** The id a label's `htmlFor` names the picker by; that label is then its name. */
  id?: string;
  placeholder?: string;
  allowEmpty?: boolean;
  proposedDisabled?: boolean;
}

/** Actor picker: curated actors first, proposals flagged. Filters keep the empty choice
 * (`placeholder`); an attribution picker sets `allowEmpty={false}` so the placeholder shows only
 * while nothing is chosen and can't be picked back, and `proposedDisabled` to list team proposals
 * without letting them be chosen (they are curated first). When the actors fail to load, their load error,
 * with Try again, stands in for the picker. */
export function ActorSelect(props: ActorSelectProps): ReactElement {
  const actors = useActors();
  if (actors.isError && actors.data === undefined)
    return <QueryState query={actors} errorTitle="Could not load the threat actors" />;
  return <ActorOptions {...props} actors={actors.data ?? []} />;
}

/** The actor picker over the catalog as loaded (empty while it loads). Its name is the enclosing Field's label,
 * the label tied to its `id`, or else "Threat actor". */
function ActorOptions({
  actors,
  value,
  onChange,
  disabled,
  includeProposed = true,
  exclude,
  id,
  placeholder = "Choose an actor…",
  allowEmpty = true,
  proposedDisabled = false,
}: ActorSelectProps & { actors: ThreatActor[] }): ReactElement {
  const labelId = useFieldLabelId();
  const { curated, proposed, unlisted } = actorGroups(actors, value, includeProposed, exclude);
  return (
    <select
      id={id}
      className="select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-labelledby={labelId}
      aria-label={labelId || id ? undefined : "Threat actor"}
    >
      {(allowEmpty || !value) && (
        <option value="" disabled={!allowEmpty}>
          {placeholder}
        </option>
      )}
      <UnlistedOption value={unlisted} />
      <optgroup label="Catalog">
        {curated.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
            {aliasSuffix(a)}
          </option>
        ))}
      </optgroup>
      {proposed.length > 0 && (
        <optgroup label="Proposed by teams">
          {proposed.map((a) => (
            <option key={a.id} value={a.id} disabled={proposedDisabled && a.id !== value}>
              {a.name} {proposedDisabled ? "(proposed: curate it first)" : "(proposed)"}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

/** The chosen actor when the catalog no longer lists it, so the picker shows it as chosen; nothing for "". */
function UnlistedOption({ value }: { value: string }): ReactElement | null {
  if (!value) return null;
  return (
    <option value={value} disabled>
      An actor no longer in the catalog
    </option>
  );
}

/** The catalog actors and the team proposals offered, and the chosen actor when it is not among them (merged
 * away; "" otherwise): it is then shown as chosen, never as another actor. */
function actorGroups(
  actors: ThreatActor[],
  value: string,
  includeProposed: boolean,
  exclude: string | undefined,
): { curated: ThreatActor[]; proposed: ThreatActor[]; unlisted: string } {
  const rows = actors.filter((a) => a.id !== exclude && (includeProposed || a.curation === "curated"));
  return {
    curated: rows.filter((a) => a.curation === "curated"),
    proposed: rows.filter((a) => a.curation === "proposed"),
    unlisted: value && actors.length > 0 && !rows.some((a) => a.id === value) ? value : "",
  };
}

function aliasSuffix(a: ThreatActor): string {
  return a.aliases.length ? ` (${a.aliases.slice(0, ALIASES_SHOWN).join(", ")})` : "";
}
