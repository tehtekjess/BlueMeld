// What the Halcyon story's checks ask of a board, in words the control window shows.
import type { Board, BoardEvent, Hands } from "../hands";
import { found, type Found } from "../story";

/** Corporate IT's first board: the phishing email, the loader and its channel. */
export const BOARD = 1;

/** Who the first board's checks read it as. */
export const TEAM = "mina";

/** The board with this number of `who`'s team. */
async function boardOf(h: Hands, who: string, number: number): Promise<Board> {
  const board = await h.board(who, number);
  if (!board) throw new Error(`${who}'s team has no investigation #${number} yet`);
  return board;
}

/** Corporate IT's board with this number, and Port Operations'. */
export const corporate = (h: Hands, number: number): Promise<Board> => boardOf(h, TEAM, number);
export const portOps = (h: Hands, number: number): Promise<Board> => boardOf(h, "aisha", number);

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

/** The event runs from `source` to `target`, by the systems' names; null: it names none there. */
export function runs(e: BoardEvent, source: string | null, target: string | null): boolean {
  return (e.source?.label ?? null) === source && (e.target?.label ?? null) === target;
}

interface Report {
  key: string;
  attack_id: string | null;
  status: string;
  threat_actor: { is_default: boolean } | null;
}

/** Each technique has a report on the board, submitted to the Intel cell and left with the Unknown actor. `who`: one
 * of the board's team. */
export async function submitted(h: Hands, who: string, b: Board, techniques: readonly string[]): Promise<Found[]> {
  const reports = await (await h.person(who)).get<Report[]>(`/investigations/${b.id}/ttp-reports`);
  return techniques.map((t) => {
    const r = reports.find((x) => x.attack_id === t);
    return found(
      `${t} is submitted, with the Unknown actor`,
      r?.status === "submitted" && !!r.threat_actor?.is_default,
      r ? `${r.key} ${r.status}` : "no report",
    );
  });
}

interface Campaign {
  name: string;
  board_ids: string[];
  theory_mode: string;
  theory_text: string | null;
}

/** The mind map of `who`'s team has a campaign of this name over these boards, with the team's own theory. */
export async function campaign(
  h: Hands,
  who: string,
  boards: readonly Board[],
  { name, theory }: { name: string; theory: string },
): Promise<Found[]> {
  const { get } = await h.person(who);
  const chart = await get<{ campaigns: Campaign[] }>(`/workspaces/${await h.workspace(who)}/chart`);
  const named = chart.campaigns.find((c) => c.name === name);
  const holds = !!named && boards.every((b) => named.board_ids.includes(b.id));
  const over = boards.map((b) => `#${b.number}`).join(" and ");
  return [
    found(`${name} holds ${over}`, holds, named ? `${named.board_ids.length} boards` : "no such campaign"),
    found(
      "The team's theory is written",
      named?.theory_mode === "own" && named.theory_text === theory,
      named?.theory_mode,
    ),
  ];
}
