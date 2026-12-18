// What the Halcyon story's checks ask of a board, in words the control window shows.
import type { Board, BoardEvent, Hands } from "../hands";
import { found, type Found } from "../story";

/** Corporate IT's first board: the phishing email, the loader and its channel. */
export const BOARD = 1;
export const TEAM = "mina";

/** Corporate IT's board with this number. */
export async function corporate(h: Hands, number: number): Promise<Board> {
  const board = await h.board(TEAM, number);
  if (!board) throw new Error(`Corporate IT has no investigation #${number} yet`);
  return board;
}

export const boardOne = (h: Hands): Promise<Board> => corporate(h, BOARD);

/** The board has a line saying it overlaps board `other`. */
export function overlaps(b: Board, other: number): Found {
  const said = b.cards.some((c) => c.kind === "system" && c.body.startsWith(`This board overlaps #${other} `));
  return found(`The board says it overlaps #${other}`, said);
}

/** The board lists a link of this relation to board `other`. */
export function linked(b: Board, what: string, relation: string, other: number): Found {
  const there = b.links.some((l) => l.relation === relation && l.other.number === other);
  return found(what, there, b.links.map((l) => `${l.relation} #${l.other.number ?? "?"}`).join(", ") || "no links");
}

const tagged = (b: Board, value: string): Board["observables"][number] | undefined =>
  b.observables.find((o) => o.value.toLowerCase() === value.toLowerCase());

/** The values are tagged on the board. */
export function tags(b: Board, what: string, values: readonly string[]): Found {
  const missing = values.filter((v) => !tagged(b, v));
  return found(what, missing.length === 0, `not tagged: ${missing.join(", ")}`);
}

/** The values are tagged and flagged as IOCs, which count at once in this organization. */
export function iocs(b: Board, what: string, values: readonly string[]): Found {
  const missing = values.filter((v) => tagged(b, v)?.ioc !== "yes");
  return found(what, missing.length === 0, `not an IOC: ${missing.join(", ")}`);
}

/** The values were left untagged. */
export function untagged(b: Board, what: string, values: readonly string[]): Found {
  const there = values.filter((v) => tagged(b, v));
  return found(what, there.length === 0, `tagged: ${there.join(", ")}`);
}

/** The board keeps at least `n` pieces of evidence. */
export function keeps(b: Board, n: number): Found {
  const what = `${n} piece${n === 1 ? "" : "s"} of evidence on the board`;
  return found(what, b.evidence.length >= n, `${b.evidence.length}`);
}

/** At least `n` events on the board are as `is` says. */
export function events(b: Board, what: string, is: (e: BoardEvent) => boolean, n = 1): Found {
  const there = b.events.filter(is).length;
  return found(what, there >= n, `${there} of ${n}`);
}

/** The event is of this kind, at this minute or second in UTC. */
export function at(e: BoardEvent, kind: string, time: string): boolean {
  return e.kind === kind && !!e.occurred_at?.startsWith(`2026-06-15T${time}`);
}
