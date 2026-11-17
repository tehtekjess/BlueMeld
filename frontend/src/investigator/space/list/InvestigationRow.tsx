import type { ReactElement } from "react";
import { Megaphone, ShieldAlert } from "lucide-react";
import { ago } from "@shared/format";
import type { Investigation } from "@shared/types";
import { Avatar } from "@shared/ui/Avatar";
import { StatusPill } from "@shared/ui/StatusPill";
import { techniquesOf } from "./listFilters";
import { ttpSummary } from "./ttpSummary";

/** A row shows this many techniques, then "+N". */
const SHOWN_TECHNIQUES = 4;
/** And this many members' avatars. */
const SHOWN_MEMBERS = 4;

/** One investigation in the list; a click or Enter opens it. */
export function InvestigationRow({ i, onOpen }: { i: Investigation; onOpen: () => void }): ReactElement {
  const ttp = ttpSummary(i.ttp_counts);
  return (
    <tr className="clickable" onClick={onOpen} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpen()}>
      <td className="mono muted">{i.number}</td>
      <td>
        <TitleCell i={i} />
      </td>
      <td>
        <StatusPill status={i.status} />
      </td>
      <td className="small nowrap">
        {ttp ? (
          <span className={`ttp-sum ${ttp.tone ? `tone-${ttp.tone}` : ""}`}>{ttp.text}</span>
        ) : (
          <span className="faint">—</span>
        )}
      </td>
      <td className="hide-sm">{i.observable_count ?? 0}</td>
      <td className="hide-sm">{i.event_count ?? 0}</td>
      <td className="hide-sm">
        <div className="avatars">
          {(i.members ?? []).slice(0, SHOWN_MEMBERS).map((m) => (
            <Avatar key={m.user_id} id={m.user_id} name={m.name} size={22} />
          ))}
        </div>
      </td>
      <td className="nowrap muted small">{ago(i.last_activity_at)}</td>
    </tr>
  );
}

/** The title, its bulletin and action-request badges, the hypothesis or summary, and the techniques. */
function TitleCell({ i }: { i: Investigation }): ReactElement {
  const techs = techniquesOf(i);
  const gist = i.hypothesis || i.summary;
  return (
    <>
      <div className="inv-title">
        {i.title}
        {i.bulletin_id && (
          <span className="badge badge-info" title="Started from a bulletin">
            <Megaphone size={11} />
          </span>
        )}
        {!!i.pending_action_requests && (
          <span className="badge badge-danger" title="Pending action requests">
            <ShieldAlert size={11} /> {i.pending_action_requests}
          </span>
        )}
      </div>
      {gist && <div className="small muted ellipsis inv-hyp">{gist}</div>}
      {techs.length > 0 && (
        <div className="row-wrap" style={{ marginTop: 3 }}>
          {techs.slice(0, SHOWN_TECHNIQUES).map((t) => (
            <span key={t} className="badge badge-outline mono">
              {t}
            </span>
          ))}
          {techs.length > SHOWN_TECHNIQUES && <span className="faint small">+{techs.length - SHOWN_TECHNIQUES}</span>}
        </div>
      )}
    </>
  );
}
