import type { ReactElement } from "react";
import { Trash2, X } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { removeLink, removeSubnet, renameSubnet, type Proposal } from "./proposal";
import { ProposalHosts } from "./ProposalHosts";

interface ProposalEditorProps {
  edit: Proposal;
  /** COP system labels by lower-case hostname and IP. */
  existing: Map<string, string>;
  onEdit: (p: Proposal) => void;
}

/** The map agent's proposal, editable: its systems, subnets and links. */
export function ProposalEditor({ edit, existing, onEdit }: ProposalEditorProps): ReactElement {
  return (
    <div className="col" style={{ gap: 14 }}>
      {edit.summary && <div className="muted small">The map agent proposes {edit.summary}.</div>}
      <section>
        <div className="section-title">Systems ({edit.hosts.length})</div>
        {edit.hosts.length ? (
          <ProposalHosts edit={edit} existing={existing} onEdit={onEdit} />
        ) : (
          <Empty title="No systems left in the proposal" />
        )}
      </section>
      <section>
        <div className="section-title">Subnets ({edit.subnets.length})</div>
        {edit.subnets.length ? (
          <ProposalSubnets edit={edit} onEdit={onEdit} />
        ) : (
          <div className="muted small">No subnets proposed; systems are placed in existing COP subnets by IP.</div>
        )}
      </section>
      <section>
        <div className="section-title">Links ({edit.links.length})</div>
        {edit.links.length ? (
          <ProposalLinks edit={edit} onEdit={onEdit} />
        ) : (
          <div className="muted small">No links proposed.</div>
        )}
      </section>
    </div>
  );
}

function ProposalSubnets({ edit, onEdit }: { edit: Proposal; onEdit: (p: Proposal) => void }): ReactElement {
  return (
    <div className="table-wrap">
      <table className="table cop-proposal">
        <thead>
          <tr>
            <th>CIDR</th>
            <th>Name</th>
            <th className="num">Systems</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {edit.subnets.map((sn, i) => (
            <tr key={`${sn.cidr}${i}`}>
              <td className="mono">{sn.cidr}</td>
              <td>
                <input
                  className="input"
                  value={sn.name || ""}
                  onChange={(e) => onEdit(renameSubnet(edit, i, e.target.value))}
                  aria-label={`Name of ${sn.cidr}`}
                />
              </td>
              <td className="num">{edit.hosts.filter((h) => h.subnet === sn.cidr).length}</td>
              <td>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 size={13} />}
                  aria-label={`Remove ${sn.cidr}`}
                  onClick={() => onEdit(removeSubnet(edit, i, sn.cidr))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProposalLinks({ edit, onEdit }: { edit: Proposal; onEdit: (p: Proposal) => void }): ReactElement {
  return (
    <ul className="cop-links">
      {edit.links.map((l, i) => (
        <li key={i}>
          <span className="mono small">{l.from}</span> <span className="muted">→</span>{" "}
          <span className="mono small">{l.to}</span>
          <Button
            size="sm"
            variant="ghost"
            icon={<X size={12} />}
            aria-label={`Remove link ${l.from} to ${l.to}`}
            onClick={() => onEdit(removeLink(edit, i))}
          />
        </li>
      ))}
    </ul>
  );
}
