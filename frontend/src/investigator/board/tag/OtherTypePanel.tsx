// "Other…": choose any type for the value, or name a new one.
import type { ReactElement } from "react";
import { ArrowLeft } from "lucide-react";
import { TypeFinder } from "@shared/observables/TypeFinder";
import { obsLabel } from "@shared/observables/labels";
import type { ConfirmedChip, Item } from "./model";

export interface OtherTypePanelProps {
  text: string;
  confirmedChip: ConfirmedChip | null;
  onAccept: (it: Item) => void;
  onBack: () => void;
}

export function OtherTypePanel({ text, confirmedChip, onAccept, onBack }: OtherTypePanelProps): ReactElement {
  return (
    <div className="tm-sub tm-finder">
      <div className="tm-subhead">
        <button type="button" className="icon-x" onClick={onBack} aria-label="Back">
          <ArrowLeft size={13} />
        </button>
        Choose a type for <b className="mono ellipsis">{text.trim()}</b>
      </div>
      <TypeFinder
        value={text}
        current={confirmedChip ? { type: confirmedChip.type, subtype: confirmedChip.subtype } : undefined}
        onPick={(v) =>
          onAccept({
            type: v.type,
            subtype: v.subtype || "",
            label: obsLabel(v.type, v.subtype),
            score: 0,
            value: v.value,
          })
        }
        onCancel={onBack}
      />
    </div>
  );
}
