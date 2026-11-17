// The "new system" form's state and its create action.
import { useState } from "react";
import { api } from "@shared/api";
import { invalidValue } from "@shared/observables/classify";
import { toast, toastError } from "@shared/toast";
import type { Band, System } from "@shared/types";
import { useInvalidateSystems } from "../data";
import { conflictOf, type IdentifierConflict } from "./conflict";
import { useSystemPanel, type SystemSeed } from "./context";
import { guessIdType, isIdType } from "./kinds";
import { useGuessedType, type GuessedType } from "./useGuessedType";

/** "auto" leaves the space to the subnets and the address. */
export type BandChoice = "auto" | Band;

/** What the form edits; `value` is the identifier's value, `host` the id of the system it runs on. */
export interface NewSystemFields {
  label: string;
  value: string;
  kind: string;
  device: string;
  band: BandChoice;
  role: string;
  host: string;
  notes: string;
}

export interface NewSystemForm {
  fields: NewSystemFields;
  set: <K extends keyof NewSystemFields>(key: K, v: NewSystemFields[K]) => void;
  /** The identifier value changed: guess its type and clear a stale conflict. */
  changeValue: (v: string) => void;
  idType: GuessedType;
  busy: boolean;
  /** The identifier already names another system. */
  conflict: IdentifierConflict | null;
  /** Nothing to name the system by yet. */
  empty: boolean;
  create: () => Promise<void>;
}

/** The fields a seed does not fill. */
const BLANK: Omit<NewSystemFields, "label" | "value"> = {
  kind: "host",
  device: "",
  band: "auto",
  role: "",
  host: "",
  notes: "",
};

/** The seed's type when it can name a system, else a guess from its value, else a hostname. */
function initialIdType(seed: SystemSeed): string {
  if (isIdType(seed.type)) return seed.type;
  return seed.value ? guessIdType(seed.value) : "host";
}

/** The POST body: blanks become "not given", and an identifier only when one was typed. */
function createBody(f: NewSystemFields, type: string): Record<string, unknown> {
  return {
    label: f.label.trim() || undefined,
    kind: f.kind,
    device_type: f.device,
    band: f.band === "auto" ? undefined : f.band,
    role: f.role,
    notes: f.notes,
    runs_on_id: f.host || undefined,
    identifiers: f.value.trim() ? [{ type, value: f.value.trim() }] : [],
  };
}

/** State for the "new system" drawer, prefilled from `seed`; `create` adds the system and opens it. */
export function useNewSystem(wsId: string, seed: SystemSeed): NewSystemForm {
  const panel = useSystemPanel();
  const invalidate = useInvalidateSystems(wsId);
  const [fields, setFields] = useState<NewSystemFields>(() => ({
    ...BLANK,
    label: seed.label || "",
    value: seed.value || "",
  }));
  // the type is guessed from the value until someone picks it by hand
  const idType = useGuessedType(initialIdType(seed), isIdType(seed.type));
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<IdentifierConflict | null>(null);
  const empty = !fields.label.trim() && !fields.value.trim();
  const set = <K extends keyof NewSystemFields>(key: K, v: NewSystemFields[K]) =>
    setFields((f) => ({ ...f, [key]: v }));

  const create = async () => {
    if (empty) return;
    // an IP that is no address is refused here, with the server's message, before anything is sent
    const problem = fields.value.trim() ? invalidValue(idType.type, fields.value) : null;
    if (problem) {
      toast(problem, { error: true });
      return;
    }
    setBusy(true);
    setConflict(null);
    try {
      const s = await api.post<System>(`/workspaces/${wsId}/systems`, createBody(fields, idType.type));
      void invalidate();
      toast(`${s.label} added`);
      panel.open(s.id);
    } catch (e) {
      const c = conflictOf(e);
      if (c) setConflict(c);
      else toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const changeValue = (v: string) => {
    set("value", v);
    idType.guess(v);
    setConflict(null);
  };
  return { fields, set, changeValue, idType, busy, conflict, empty, create };
}
