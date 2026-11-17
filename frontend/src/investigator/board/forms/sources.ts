// Where a search was run, as Add findings and Log a check offer it: one list for both, and Other with a name.

/** The sources a search can come from; "Other" asks for a name. */
export const SEARCH_SOURCES: readonly string[] = [
  "Splunk",
  "CrowdStrike Falcon",
  "Kibana / Elastic",
  "Host analysis",
  "Email",
  "Other",
];
export const OTHER_SOURCE = "Other";

/** The source as saved: the one picked, or the name typed for Other; trimmed. */
export function sourceNamed(source: string, otherSource: string): string {
  return (source === OTHER_SOURCE ? otherSource : source).trim();
}
