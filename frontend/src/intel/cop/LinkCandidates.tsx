import type { ReactElement, ReactNode } from "react";
import { Link2, Plus } from "lucide-react";
import { typeLabel } from "@shared/observables/labels";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { Loading } from "@shared/ui/Loading";
import { useSubmit } from "@shared/ui/useSubmit";
import { SystemPill } from "@shared/board/SystemPill";
import type { CopLinkCandidate } from "@shared/types";
import { promoteKey, useLinkActions, type LinkActions, type PromoteCandidate } from "./useLinkActions";

type LinkCandidate = Extract<CopLinkCandidate, { kind: "link" }>;

interface LinkCandidatesProps {
  rows: CopLinkCandidate[] | undefined;
  loading: boolean;
  /** The organization's network model, which says what a link means. */
  model?: string;
}

/** The link candidates tab: team systems that match a COP system, and values several teams'
 * unlinked systems share, to promote into the COP. */
export function LinkCandidates({ rows, loading, model }: LinkCandidatesProps): ReactElement {
  const actions = useLinkActions();
  if (loading) return <Loading />;
  const links = (rows ?? []).filter((r): r is LinkCandidate => r.kind === "link");
  const promos = (rows ?? []).filter((r): r is PromoteCandidate => r.kind === "promote");
  if (!links.length && !promos.length)
    return (
      <div className="panel">
        <Empty icon={<Link2 size={28} />} title="Nothing to link">
          Every team system that matches a COP identifier is linked, and no value is shared by two teams' unlinked
          systems.
        </Empty>
      </div>
    );
  return (
    <div className="col" style={{ gap: 14 }}>
      <p className="muted small" style={{ margin: 0 }}>
        {model === "shared_network"
          ? "Linking says a team's system is the same real machine as the COP system."
          : "Linking says a team's system is that team's copy of the COP system in its own enclave."}{" "}
        Teams never see each other's systems through a link.
      </p>
      {links.length > 0 && <LinkMatches links={links} actions={actions} />}
      {promos.length > 0 && <Promotions promos={promos} actions={actions} />}
    </div>
  );
}

function LinkMatches({ links, actions }: { links: LinkCandidate[]; actions: LinkActions }): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>
          Matches an existing COP system <span className="badge">{links.length}</span>
        </h3>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Team system</th>
              <th>Workspace</th>
              <th>COP system</th>
              <th>Matched on</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {links.map((c) => (
              <tr key={c.system.id}>
                <td>
                  <SystemPill s={c.system} />
                </td>
                <td className="nowrap">{c.system.workspace_name}</td>
                <td>{c.cop_system?.label || c.cop_system_id}</td>
                <td className="mono small">{c.matched.join(", ")}</td>
                <td>
                  <RowAction
                    variant="primary"
                    icon={<Link2 size={13} />}
                    onRun={() => actions.link(c.system.id, c.cop_system_id)}
                  >
                    Link
                  </RowAction>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Promotions({ promos, actions }: { promos: PromoteCandidate[]; actions: LinkActions }): ReactElement {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>
          Seen by several teams, not in the COP <span className="badge">{promos.length}</span>
        </h3>
        <span className="muted small">
          Promote to create a COP system from the first team's system and link the others
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Identifier</th>
              <th>Team systems</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {promos.map((c) => (
              <tr key={promoteKey(c)}>
                <td>
                  <span className="badge">{typeLabel(c.type)}</span> <span className="mono">{c.value}</span>
                </td>
                <td className="small">
                  {c.systems.map((s) => (
                    <div key={s.id} className="row" style={{ gap: 6 }}>
                      <SystemPill s={s} /> <span className="muted">{s.workspace_name}</span>
                    </div>
                  ))}
                </td>
                <td>
                  <RowAction icon={<Plus size={13} />} onRun={() => actions.promote(c)}>
                    Promote to the COP
                  </RowAction>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface RowActionProps {
  icon: ReactNode;
  variant?: "primary";
  /** The row's request; a rejection is toasted. */
  onRun: () => Promise<void>;
  children: ReactNode;
}

/** A row's Link or Promote button. Each row guards its own request: a second click while it is in flight
 * sends nothing, whatever the other rows do. */
function RowAction({ icon, variant, onRun, children }: RowActionProps): ReactElement {
  const { submit, busy } = useSubmit(onRun);
  return (
    <Button size="sm" variant={variant} icon={icon} busy={busy} onClick={() => void submit()}>
      {children}
    </Button>
  );
}
