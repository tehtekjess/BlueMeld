/** A version title without the leading report key ("BLUE1-T5 Archive via…" -> "Archive via…"). */
export function plainTitle(v: { title: string; key: string }): string {
  return v.key && v.title.startsWith(v.key + " ") ? v.title.slice(v.key.length + 1) : v.title;
}
