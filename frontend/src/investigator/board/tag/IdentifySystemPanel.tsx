// "This identifies… a system": pick the system the value names, or create one named by it.
import type { ReactElement } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { SystemPicker } from "../forms/SystemPicker";
import type { Item } from "./model";

export interface IdentifySystemPanelProps {
  wsId: string;
  item: Item;
  onIdentify: (sys: { id: string; label: string }) => void;
  onNewSystem: () => void;
  onBack: () => void;
}

export function IdentifySystemPanel({
  wsId,
  item,
  onIdentify,
  onNewSystem,
  onBack,
}: IdentifySystemPanelProps): ReactElement {
  return (
    <div className="tm-sub">
      <div className="tm-subhead">
        <button type="button" className="icon-x" onClick={onBack} aria-label="Back">
          <ArrowLeft size={13} />
        </button>
        Which system does <b className="mono">{item.value}</b> identify?
      </div>
      <SystemPicker
        wsId={wsId}
        value={null}
        allowTyped={false}
        autoFocus
        placeholder="Search systems"
        onChange={(v) => {
          if (v && "system_id" in v) onIdentify({ id: v.system_id, label: v.label });
        }}
      />
      <button type="button" className="tm-row" onClick={onNewSystem}>
        <Plus size={14} /> <span className="grow">New system named by {item.value}</span>
      </button>
    </div>
  );
}
