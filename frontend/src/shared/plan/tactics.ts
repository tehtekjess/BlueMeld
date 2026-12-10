// What each ATT&CK tactic covers in plain words, for the plan's tactics. The server lists the tactics themselves, in
// the matrix's order, so one it lists that has no line here still works.
import { TACTIC_LABEL } from "../format";

/** What a tactic covers, as a hunter would ask it, by the tactic's shortname. */
const GLOSSES: Readonly<Record<string, string>> = {
  reconnaissance: "How the actor studied the target",
  "resource-development": "What the actor built or bought",
  "initial-access": "How the actor got in",
  execution: "What the actor ran",
  persistence: "How the actor stays in",
  "privilege-escalation": "How the actor gained more rights",
  "defense-evasion": "How the actor hides",
  "credential-access": "How the actor steals passwords and keys",
  discovery: "What the actor looked at",
  "lateral-movement": "How the actor moves between machines",
  collection: "What the actor gathers",
  "command-and-control": "How the actor controls machines",
  exfiltration: "What the actor takes out",
  impact: "What the actor breaks",
};

/** What the tactic covers ("How the actor got in"); undefined for one BlueMeld has no words for. */
export function tacticGloss(id: string): string | undefined {
  return GLOSSES[id];
}

/** A tactic's name as the rest of BlueMeld writes it ("Initial access"), or the catalog's own for one it doesn't
 * know. */
export function tacticName(t: { id: string; name: string }): string {
  return TACTIC_LABEL[t.id] ?? t.name;
}
