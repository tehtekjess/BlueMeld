import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/api";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import { QueryView } from "@shared/ui/QueryView";
import { toast, toastError } from "@shared/toast";
import { keys, useOrg, type WebhookRow } from "../data";
import { Toggle } from "../common/Toggle";
import { toggled } from "../sets";
import { EventPicker } from "./EventPicker";

/** A new webhook's signing secret, shown once. */
export interface WebhookSecret {
  name: string;
  secret: string;
}

interface WebhookModalProps {
  /** The webhook to edit, or null to create one. */
  hook: WebhookRow | null;
  onClose: () => void;
  onCreated: (r: WebhookSecret) => void;
}

const NO_HOOK: Pick<WebhookRow, "name" | "url" | "kind" | "event_types" | "urgent_only"> = {
  name: "",
  url: "",
  kind: "generic",
  event_types: [],
  urgent_only: false,
};

/** Creates a webhook (then hands its signing secret to `onCreated`) or edits one. */
export function WebhookModal({ hook, onClose, onCreated }: WebhookModalProps): ReactElement {
  const org = useOrg();
  const qc = useQueryClient();
  const initial = hook ?? NO_HOOK;
  const [name, setName] = useState(initial.name);
  const [url, setUrl] = useState(initial.url);
  const [kind, setKind] = useState<WebhookRow["kind"]>(initial.kind);
  const [allEvents, setAllEvents] = useState(initial.event_types.length === 0);
  const [events, setEvents] = useState<Set<string>>(new Set(initial.event_types));
  const [urgentOnly, setUrgentOnly] = useState(initial.urgent_only);
  const [busy, setBusy] = useState(false);

  const save = async (): Promise<void> => {
    if (!name.trim() || !/^https?:\/\//.test(url.trim())) {
      toast("A name and an http(s) URL are required", { error: true });
      return;
    }
    if (!allEvents && !events.size) {
      toast("Pick at least one event, or send all", { error: true });
      return;
    }
    const body = {
      name: name.trim(),
      url: url.trim(),
      kind,
      event_types: allEvents ? [] : [...events],
      urgent_only: urgentOnly,
    };
    setBusy(true);
    try {
      if (hook) {
        await api.patch(`/admin/webhooks/${hook.id}`, body);
        toast("Webhook updated");
        onClose();
      } else {
        const r = await api.post<{ secret: string }>("/admin/webhooks", body);
        onCreated({ name: body.name, secret: r.secret });
      }
      void qc.invalidateQueries({ queryKey: keys.webhooks });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={hook ? `Edit ${hook.name}` : "New webhook"}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save}>
            {hook ? "Save" : "Create and show secret"}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <div className="form-row">
          <Field label="Name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <KindField kind={kind} onChange={setKind} />
        </div>
        <Field label="URL">
          <input className="input mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
        </Field>
        <div className="field">
          <label>Events</label>
          <label className="check small">
            <input type="radio" checked={allEvents} onChange={() => setAllEvents(true)} /> All events
          </label>
          <label className="check small">
            <input type="radio" checked={!allEvents} onChange={() => setAllEvents(false)} /> Only these:
          </label>
          {!allEvents && (
            <QueryView query={org} errorTitle="Could not load the event types">
              {(o) => (
                <EventPicker
                  options={o.options.webhook_events}
                  selected={events}
                  onToggle={(e, on) => setEvents(toggled(events, e, on))}
                />
              )}
            </QueryView>
          )}
        </div>
        <Toggle
          checked={urgentOnly}
          onChange={setUrgentOnly}
          label="Urgent only"
          hint="Deliver only urgent events (urgent action requests). Use for paging channels."
        />
      </div>
    </Modal>
  );
}

function KindField({
  kind,
  onChange,
}: {
  kind: WebhookRow["kind"];
  onChange: (k: WebhookRow["kind"]) => void;
}): ReactElement {
  return (
    <Field
      label="Kind"
      hint={kind === "generic" ? "JSON envelope with the event payload" : "Short chat message with a link"}
    >
      <select className="select" value={kind} onChange={(e) => onChange(e.target.value as WebhookRow["kind"])}>
        <option value="generic">Generic (JSON)</option>
        <option value="slack">Slack incoming webhook</option>
        <option value="teams">Microsoft Teams</option>
      </select>
    </Field>
  );
}
