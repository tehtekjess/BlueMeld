import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, RefreshCw, Send, Trash2, Webhook as WebhookIcon } from "lucide-react";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Confirm } from "@shared/ui/Confirm";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import { toast } from "@shared/toast";
import { keys, useWebhooks, type WebhookRow } from "../data";
import { SecretOnce } from "../common/SecretOnce";
import { WebhookModal, type WebhookSecret } from "./WebhookModal";

/** After a test event is queued, reload the list once its delivery has had time to show. */
const TEST_DELIVERY_REFRESH_MS = 4000;

/** The signed webhooks: list with recent deliveries, test, create, edit, pause, and delete. */
export function WebhooksPanel(): ReactElement {
  const { data: hooks, isLoading, error, refetch } = useWebhooks();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<WebhookRow | "new" | null>(null);
  const [secret, setSecret] = useState<WebhookSecret | null>(null);
  const [deleting, setDeleting] = useState<WebhookRow | null>(null);
  const reload = (): void => void qc.invalidateQueries({ queryKey: keys.webhooks });

  // a row runs these one at a time and toasts their errors (HookRow)
  const test = async (h: WebhookRow): Promise<void> => {
    await api.post(`/admin/webhooks/${h.id}/test`);
    toast("Test event queued for this webhook only; delivery status appears here within a few seconds");
    setTimeout(reload, TEST_DELIVERY_REFRESH_MS);
  };
  const toggle = async (h: WebhookRow): Promise<void> => {
    await api.patch(`/admin/webhooks/${h.id}`, { active: !h.active });
    // keep the row busy until it shows the new state, so Pause can't be sent again from a stale button
    await qc.invalidateQueries({ queryKey: keys.webhooks });
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <WebhookIcon size={16} className="muted" />
        <h3>Webhooks</h3>
        <Button
          size="sm"
          variant="ghost"
          icon={<RefreshCw size={14} />}
          onClick={reload}
          aria-label="Refresh"
          title="Refresh"
        />
        <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setEditing("new")}>
          New webhook
        </Button>
      </div>
      <div className="panel-pad small muted" style={{ paddingBottom: 0 }}>
        Deliveries are signed:{" "}
        <span className="mono">X-BlueMeld-Signature: sha256=HMAC(secret, timestamp + "." + body)</span> with{" "}
        <span className="mono">X-BlueMeld-Timestamp</span>. Failures retry with backoff. Slack and Teams subscribers get
        one sentence per event with a link to it; urgent-only subscribers page on urgent action requests.
      </div>
      <WebhooksList
        hooks={hooks}
        isLoading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        onTest={test}
        onEdit={setEditing}
        onToggle={toggle}
        onDelete={setDeleting}
      />
      {editing && (
        <WebhookModal
          hook={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onCreated={(r) => {
            setEditing(null);
            setSecret(r);
          }}
        />
      )}
      {secret && (
        <SecretOnce
          title={`Signing secret for ${secret.name}`}
          values={[{ label: "Signing secret", value: secret.secret }]}
          onClose={() => setSecret(null)}
        />
      )}
      {deleting && (
        <Confirm
          title={`Delete ${deleting.name}?`}
          body="Pending deliveries to this endpoint are dropped."
          confirmLabel="Delete"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            // errors propagate: Confirm stays open and shows them
            await api.del(`/admin/webhooks/${deleting.id}`);
            reload();
          }}
        />
      )}
    </section>
  );
}

interface WebhooksListProps {
  hooks: WebhookRow[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  onTest: (h: WebhookRow) => Promise<void>;
  onEdit: (h: WebhookRow) => void;
  onToggle: (h: WebhookRow) => Promise<void>;
  onDelete: (h: WebhookRow) => void;
}

function WebhooksList({ hooks, isLoading, error, onRetry, ...row }: WebhooksListProps): ReactElement {
  if (error && !hooks) return <LoadError error={error} onRetry={onRetry} title="Could not load the webhooks" />;
  if (isLoading) return <Loading />;
  if (!hooks?.length) return <Empty title="No webhooks" />;
  return (
    <div className="table-wrap" style={{ marginTop: 12 }}>
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Kind</th>
            <th>Events</th>
            <th>Recent deliveries</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {hooks.map((h) => (
            <HookRow key={h.id} hook={h} {...row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface HookRowProps extends Pick<WebhooksListProps, "onTest" | "onEdit" | "onToggle" | "onDelete"> {
  hook: WebhookRow;
}

/** A webhook's row. Its test and pause actions run one at a time: a second click while one is in flight
 * sends nothing. */
function HookRow({ hook: h, onTest, onEdit, onToggle, onDelete }: HookRowProps): ReactElement {
  const { running, run } = useExclusiveSubmit<"test" | "toggle">();
  return (
    <tr>
      <td>
        <div style={{ fontWeight: 600 }}>{h.name}</div>
        <div className="tiny muted mono ellipsis" style={{ maxWidth: 320 }} title={h.url}>
          {h.url}
        </div>
      </td>
      <td>
        <span className="badge">{h.kind}</span>
        {h.urgent_only && (
          <span className="badge badge-danger" style={{ marginLeft: 4 }}>
            urgent only
          </span>
        )}
      </td>
      <td className="small">
        {h.event_types.length ? `${h.event_types.length} selected` : <span className="muted">All events</span>}
      </td>
      <td>
        <DeliveryDots recent={h.recent} />
      </td>
      <td>{h.active ? <span className="badge badge-ok">Active</span> : <span className="badge">Paused</span>}</td>
      <td>
        <div className="row" style={{ gap: 2 }}>
          <Button
            size="sm"
            variant="ghost"
            icon={<Send size={14} />}
            busy={running === "test"}
            disabled={running !== null || !h.active}
            onClick={() => run("test", () => onTest(h))}
            title={h.active ? "Send a test event" : "Resume the webhook to send a test event"}
            aria-label="Send a test event"
          />
          <Button
            size="sm"
            variant="ghost"
            icon={<Pencil size={14} />}
            onClick={() => onEdit(h)}
            title="Edit"
            aria-label="Edit"
          />
          <Button
            size="sm"
            variant="ghost"
            busy={running === "toggle"}
            disabled={running !== null}
            onClick={() => run("toggle", () => onToggle(h))}
          >
            {h.active ? "Pause" : "Resume"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Trash2 size={14} />}
            onClick={() => onDelete(h)}
            title="Delete"
            aria-label="Delete"
          />
        </div>
      </td>
    </tr>
  );
}

/** One dot per recent delivery, coloured by its status; the tooltip lists them. */
function DeliveryDots({ recent }: { recent: WebhookRow["recent"] }): ReactElement {
  if (!recent.length) return <span className="faint small">none yet</span>;
  return (
    <span className="delivery-dots" title={recent.map(deliveryLine).join("\n")}>
      {recent.map((d) => (
        <span key={d.id} className={d.status} />
      ))}
    </span>
  );
}

function deliveryLine(d: WebhookRow["recent"][number]): string {
  return `#${d.id} ${d.status}${d.response_status ? ` (${d.response_status})` : ""}${d.error ? `: ${d.error}` : ""}`;
}
