// The Summary tab's action requests and remediations.
import type { ReactElement } from "react";
import { ShieldAlert } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import { Section } from "@shared/ui/Section";
import { Term } from "@shared/ui/Term";
import type { ActionRequest } from "@shared/types";
import { useActionRequests } from "../../data";
import { useSystemPanel } from "../../systems/context";
import { canEdit, useBoardCtx } from "../ctx";
import type { ActionPreset } from "../modals/ActionForm";
import { ActionRequestItem } from "./ActionRequestItem";
import { Remediations } from "./Remediations";

export interface ActionsSectionProps {
  /** Raise an action request (from a remediation, with its preset). */
  onAction: (p?: ActionPreset) => void;
  /** Resubmit a returned action request. */
  onResubmit: (ar: ActionRequest) => void;
}

export function ActionsSection({ onAction, onResubmit }: ActionsSectionProps): ReactElement {
  const b = useBoardCtx();
  const edit = canEdit(b);
  const systemPanel = useSystemPanel();
  const actions = useActionRequests(b.invId);
  const list = actions.data ?? [];
  return (
    <Section
      title={<Term id="action_request">Actions and remediations</Term>}
      count={list.length}
      actions={
        b.perms.can_raise_action && (
          <Button size="sm" variant="ghost" icon={<ShieldAlert size={13} />} onClick={() => onAction()}>
            Request action
          </Button>
        )
      }
    >
      {queryFailed(actions) && (
        <LoadError
          error={actions.error}
          onRetry={() => void actions.refetch()}
          title="Could not load the action requests"
        />
      )}
      {actions.isLoading && <Loading />}
      {list.length > 0 && (
        <div className="col" style={{ gap: 6 }}>
          {list.map((a) => (
            <ActionRequestItem
              key={a.id}
              ar={a}
              onResubmit={b.perms.team && b.perms.can_edit ? () => onResubmit(a) : undefined}
              onSystem={systemPanel.open}
            />
          ))}
        </div>
      )}
      {edit && <Remediations onRequest={onAction} />}
      {!edit && actions.isSuccess && !list.length && <p className="rsec-prompt">No action requests.</p>}
    </Section>
  );
}
