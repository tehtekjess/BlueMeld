/** Join the class names that are set: `cx("btn", busy && "busy")`. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** A value as a kebab-case class-name part: "under_review" → "under-review", "AMBER+STRICT" → "amber-strict". */
export function kebab(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}
