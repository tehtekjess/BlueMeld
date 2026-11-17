// The board's members (the first few, marked when they are here) and its other visitors.
import type { ReactElement } from "react";
import { Avatar } from "@shared/ui/Avatar";
import { cx } from "@shared/ui/cx";
import type { PresenceEntry } from "./usePresence";

/** Members shown by avatar; the rest are counted. */
const MAX_MEMBER_AVATARS = 6;

export interface PresenceAvatarsProps {
  members: readonly { user_id: string; name: string }[];
  /** Who is on the board now. */
  people: readonly PresenceEntry[];
}

export function PresenceAvatars({ members, people }: PresenceAvatarsProps): ReactElement {
  const online = new Set(people.map((p) => p.user_id));
  const visitors = people.filter((p) => !members.some((m) => m.user_id === p.user_id));
  const hidden = members.length - MAX_MEMBER_AVATARS;
  return (
    <div className="presence" aria-label="Members">
      {members.slice(0, MAX_MEMBER_AVATARS).map((m) => (
        <span key={m.user_id} className={cx("presence-av", online.has(m.user_id) && "online")}>
          <Avatar
            id={m.user_id}
            name={m.name}
            size={24}
            title={`${m.name}${online.has(m.user_id) ? " (here now)" : ""}`}
          />
        </span>
      ))}
      {visitors.map((p) => (
        <span key={p.user_id} className="presence-av online">
          <Avatar id={p.user_id} name={p.name} size={24} title={`${p.name} (here now)`} />
        </span>
      ))}
      {hidden > 0 && <span className="faint small">+{hidden}</span>}
    </div>
  );
}
