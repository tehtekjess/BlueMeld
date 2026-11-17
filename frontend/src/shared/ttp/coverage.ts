// Required-field coverage on a TTP report's form.
import type { FormField } from "../types";

/** Mark fields whose one-of group (`required_group`) another field already satisfies. */
export function withCoverage(fields: FormField[]): FormField[] {
  const met = new Set(fields.filter((f) => f.required_group && f.satisfied).map((f) => f.required_group));
  return fields.map((f) =>
    !f.satisfied && f.required_group && met.has(f.required_group) ? { ...f, covered: true } : f,
  );
}
