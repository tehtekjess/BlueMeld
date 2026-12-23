// The buttons in a stream card's header: make events, use a coach draft, reply, the "…" menu,
// and on a deconfliction notice, the ways to the other board (only Open board while the person hides
// the advanced tools; Link and consolidation stay in the header's More menu).
import type { ReactElement } from "react";
import { CalendarPlus, Check, CornerUpLeft, Eye, GitMerge, Link2, Waypoints } from "lucide-react";
import { SystemPill } from "@shared/board/SystemPill";
import { metaNumber, metaString, metaStrings } from "@shared/board/cardMeta";
import { Button } from "@shared/ui/Button";
import { useAdvancedTools } from "@shared/useAdvancedTools";
import type { Card, System } from "@shared/types";
import { cardRules, hasEventText, type BoardApi, type OtherBoard } from "../ctx";
import { rewriteTarget } from "./applyRewrite";
import { CardMenu } from "./CardMenu";

/** What a card's buttons need from the stream. */
export interface CardActionEnv {
  b: BoardApi;
  /** The team can change the board's structure. */
  edit: boolean;
  meId: string;
  /** Cards picked for a TTP report. */
  picked: ReadonlySet<string>;
  systems: ReadonlyMap<string, System>;
  openSystem: (id: string) => void;
  onAskGold: (card: Card) => void;
  onReply: (card: Card) => void;
  onTombstone: (card: Card) => void;
  /** A query card's search details. */
  onSearch: (card: Card) => void;
  onEdit: (cardId: string) => void;
  /** A card action is in flight (until the board has reloaded): the others wait. */
  busy: boolean;
  /** Run an action that reports its own outcome, unless a card action is in flight. */
  act: (fn: () => Promise<unknown>) => void;
  /** Run a card request, unless one is in flight; a toast reports the outcome and the board refreshes. */
  run: (fn: () => Promise<unknown>, done?: string) => void;
}

type Item = (env: CardActionEnv, c: Card) => ReactElement | null;

/** Kinds whose text holds no events: an event already is one, and a check found nothing. */
const NO_EVENT_KINDS: readonly string[] = ["event", "check"];

const makeEvents: Item = (env, c) => {
  if (!env.edit || NO_EVENT_KINDS.includes(c.kind) || !hasEventText(c)) return null;
  return (
    <Button
      key="ev"
      size="sm"
      variant="ghost"
      icon={<CalendarPlus size={13} />}
      onClick={() => env.b.suggestEvents(c.id)}
      title="Make events from the timestamps in this card (M)"
    >
      Make events
    </Button>
  );
};

const applyDraft: Item = (env, c) => {
  if (c.kind !== "coach" || c.meta.type !== "rewrite" || !c.meta.draft || !env.edit) return null;
  const apply = (): void => {
    const target = rewriteTarget(c, env.b.invId);
    if (target) env.run(target.apply, target.done);
  };
  return (
    <Button key="use" size="sm" variant="ghost" icon={<Check size={13} />} disabled={env.busy} onClick={apply}>
      Use this draft
    </Button>
  );
};

const reply: Item = (env, c) => {
  if (!env.b.perms.can_post) return null;
  return (
    <Button
      key="reply"
      size="sm"
      variant="ghost"
      icon={<CornerUpLeft size={13} />}
      onClick={() => env.onReply(c)}
      title="Reply"
      aria-label="Reply"
    />
  );
};

const menu: Item = (env, c) => {
  const rules = cardRules(env.b, c);
  if (!rules.menu) return null;
  return (
    <CardMenu
      key="more"
      card={c}
      rules={rules}
      perms={env.b.perms}
      mine={c.author_id === env.meId}
      picked={env.picked.has(c.id)}
      goldLabel={env.b.labels.gold || "Gold"}
      onToggleSelect={() => env.b.toggleCard(c.id)}
      onAskGold={() => env.onAskGold(c)}
      onEdit={() => env.onEdit(c.id)}
      onTombstone={() => env.onTombstone(c)}
      onSearch={() => env.onSearch(c)}
      run={env.run}
    />
  );
};

const ITEMS: readonly Item[] = [makeEvents, applyDraft, reply, menu];

/** The other board a deconfliction notice is about. */
function matchedBoard(c: Card): OtherBoard {
  return {
    id: metaString(c.meta, "match_id") ?? "",
    number: metaNumber(c.meta, "match_number") ?? 0,
    title: metaString(c.meta, "match_title") ?? "",
  };
}

/** A deconfliction notice's actions, for the team, when it names another board: one that a consolidation in an earlier
 * version brought along can name the board it is on. */
function deconflictionActions(env: CardActionEnv, c: Card): ReactElement | null {
  const other = matchedBoard(c);
  if (!other.id || other.id === env.b.invId || !env.b.perms.team) return null;
  return <DeconflictionActions env={env} c={c} other={other} />;
}

/** The shared systems, then Hop, Peek, Link and Consolidate; with advanced tools hidden, only Open board. */
function DeconflictionActions({ env, c, other }: { env: CardActionEnv; c: Card; other: OtherBoard }): ReactElement {
  const advanced = useAdvancedTools();
  const perms = env.b.perms;
  const shared = metaStrings(c.meta, "shared_systems")
    .map((id) => env.systems.get(id))
    .filter((s): s is System => !!s);
  const { hop, peek, link, consolidate } = env.b.adjacency;
  const linked = env.b.board.links.some((l) => l.other.id === other.id);
  const pills = shared.map((s) => <SystemPill key={s.id} s={s} onClick={() => env.openSystem(s.id)} />);
  if (!advanced)
    return (
      <span className="row deconf-actions">
        {pills}
        <Button size="sm" icon={<Waypoints size={12} />} onClick={() => hop(other)} title="Go to that board">
          Open board
        </Button>
      </span>
    );
  return (
    <span className="row deconf-actions">
      {pills}
      <Button
        size="sm"
        icon={<Waypoints size={12} />}
        onClick={() => hop(other)}
        title="Go to that board (Alt+← comes back)"
      >
        Hop
      </Button>
      <Button
        size="sm"
        icon={<Eye size={12} />}
        onClick={() => peek(other.id)}
        title="See only the overlap without leaving"
      >
        Peek
      </Button>
      {!linked && perms.can_link && (
        <Button size="sm" icon={<Link2 size={12} />} disabled={env.busy} onClick={() => env.act(() => link(other.id))}>
          Link
        </Button>
      )}
      {perms.can_merge && (
        <Button size="sm" icon={<GitMerge size={12} />} onClick={() => consolidate(other)}>
          Consolidate
        </Button>
      )}
    </span>
  );
}

/** The header buttons for card `c`, or null when it has none (the header then shows none). */
export function cardActions(env: CardActionEnv, c: Card): ReactElement | null {
  if (c.kind === "system") return c.meta.type === "deconfliction" ? deconflictionActions(env, c) : null;
  const items = ITEMS.map((item) => item(env, c)).filter((x): x is ReactElement => x !== null);
  return items.length ? <>{items}</> : null;
}
