// Where a question on a team's plan is. Every link to one is made here.

/** The address of a question, within the area whose page of that plan is at `planPath` ("/w/ws_1/plan" in the
 * investigator, "/plan/ws_1" in the Intel console and Management). It leads to the question in the plan's list, which
 * a link on the plan itself leaves arranged as it is (`search`). */
export function questionPath(planPath: string, id: string, search = ""): string {
  return `${planPath}${search && `?${search}`}#${id}`;
}
