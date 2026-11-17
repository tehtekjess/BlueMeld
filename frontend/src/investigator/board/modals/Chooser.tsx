// Pick one item from a short list (which card to suggest events from).
import type { ReactElement } from "react";
import { Empty } from "@shared/ui/Empty";
import { Modal } from "@shared/ui/Modal";

export interface ChooserOption {
  id: string;
  label: string;
  sub?: string;
}

export interface ChooserProps {
  title: string;
  options: ChooserOption[];
  onPick: (id: string) => void;
  onClose: () => void;
  /** What to say when there is nothing to choose from. */
  empty?: string;
}

/** Pick one option from a list; picking closes the dialog first. */
export function Chooser({ title, options, onPick, onClose, empty }: ChooserProps): ReactElement {
  return (
    <Modal title={title} onClose={onClose}>
      {options.length ? (
        <div className="tech-list">
          {options.map((o) => (
            <button
              key={o.id}
              className="tech-item"
              onClick={() => {
                onClose();
                onPick(o.id);
              }}
            >
              <span className="grow ellipsis">{o.label}</span>
              {o.sub && <span className="faint tiny">{o.sub}</span>}
            </button>
          ))}
        </div>
      ) : (
        <Empty>{empty || "Nothing to choose from yet."}</Empty>
      )}
    </Modal>
  );
}
