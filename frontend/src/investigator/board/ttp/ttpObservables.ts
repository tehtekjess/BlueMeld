// Filing observables on a TTP report: under a template field, or as supporting ("" field key).
import { api } from "@shared/api";
import type { TypedValue } from "@shared/observables/TypeFinder";
import { obsLabel } from "@shared/observables/labels";
import type { ObservableValue } from "../forms/endpoints";
import type { FormCall } from "./formCalls";

/** The body that files a picked observable under `fieldKey`: by id, or by typed value. */
export function obsPayload(v: NonNullable<ObservableValue>, fieldKey: string): Record<string, string | null> {
  return v.observable_id
    ? { observable_id: v.observable_id, field_key: fieldKey }
    : { type: v.type, subtype: v.subtype, value: v.value, field_key: fieldKey };
}

export interface RetypeOptions {
  ttpId: string;
  /** The filed observable. */
  o: { observable_id: string; type: string; subtype: string | null };
  /** Its new type. */
  v: TypedValue;
  fieldKey: string;
  call: FormCall;
}

/** A filed observable with the wrong type. A different subtype refines the same observable
 * (md5 -> ja3); a different type files the value under that type instead (the board keeps the
 * old observable; only this report's link changes). */
export function retype({ ttpId, o, v, fieldKey, call }: RetypeOptions): Promise<void> | undefined {
  if (v.type === o.type) {
    if ((v.subtype || "") === (o.subtype || "")) return undefined;
    return call(
      () => api.patch(`/observables/${o.observable_id}`, { subtype: v.subtype }),
      `Changed to ${obsLabel(v.type, v.subtype)}`,
    );
  }
  return call(
    async () => {
      await api.post(`/ttp-reports/${ttpId}/observables`, {
        type: v.type,
        subtype: v.subtype,
        value: v.value,
        field_key: fieldKey,
      });
      await api.del(`/ttp-reports/${ttpId}/observables/${o.observable_id}?field_key=${encodeURIComponent(fieldKey)}`);
    },
    `Changed to ${obsLabel(v.type, v.subtype)}`,
  );
}
