// The keyboard shortcuts of the board and of the tag menu, and the glossary of BlueMeld's words.
import type { ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { TERM_IDS, useGlossary } from "@shared/glossary";
import { Modal } from "@shared/ui/Modal";

/** The board's shortcuts; `investigations` is the organization's word for them, in lower case. */
export function boardShortcuts(investigations: string): [string, string][] {
  return [
    ["F", "Add findings: paste what a search or a tool found, review it, save it all"],
    ["V", "Write a note or paste (focus the composer)"],
    ["S", "Attach a screenshot or file"],
    ["I", "Tag the selected text (or add an observable by value)"],
    ["Alt+T", "Tag menu anywhere, also while typing"],
    ["E", "New event"],
    ["Shift+T", "Report as TTP from the selected events and cards"],
    ["X", "Select or unselect the current card for a TTP report"],
    ["N", `Adjacent ${investigations}`],
    ["Alt+←", "Back to the board you hopped from"],
    ["H", "Change the hypothesis"],
    ["C", "@coach"],
    ["G", "Ask Gold"],
    ["A", "Request action"],
    ["L", "Link investigation"],
    ["P", "Draft replay"],
    ["1 … 6", "Side pane tabs"],
    ["J / K", "Next / previous card"],
    ["M", "Make events from the selected card"],
    ["O", "Promote the selected card to evidence"],
    ["T", "Pin or unpin the selected card"],
    ["Enter", "In the composer: finish the card (Shift+Enter for a new line)"],
    ["Esc", "Close the drawer / clear the selection"],
    ["?", "This help"],
  ];
}

export const TAG_KEYS: [string, string][] = [
  ["Enter", "Accept the highlighted type (the best guess first)"],
  ["1 … 9", "Pick a numbered type"],
  ["→ / ←", "Show or hide a group's subtypes"],
  ["I", "Toggle flag as IOC"],
  ["Esc", "Cancel"],
];

/** Keys and what they do; a key written "J / K" is shown as two keys. */
function KeyTable({ rows }: { rows: [string, string][] }): ReactElement {
  return (
    <table className="table">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <td className="nowrap">
              {k.split(" / ").map((x, i) => (
                <span key={i}>
                  {i > 0 && " / "}
                  <span className="kbd">{x}</span>
                </span>
              ))}
            </td>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Every glossary term with its plain meaning and longer explanation, in the organization's labels. */
function Glossary(): ReactElement {
  const words = useGlossary();
  return (
    <dl className="glossary">
      {TERM_IDS.map((id) => (
        <div key={id} className="glossary-entry">
          <dt>{words[id].term}</dt>
          <dd>
            {words[id].short} <span className="muted">{words[id].long}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The keyboard shortcuts of the board and of the tag menu, then the glossary. */
export function Help({ onClose }: { onClose: () => void }): ReactElement {
  const shortcuts = boardShortcuts((useLabels().investigations || "investigations").toLowerCase());
  return (
    <Modal title="Keyboard" onClose={onClose} wide>
      <KeyTable rows={shortcuts} />
      <div className="section-title" style={{ marginTop: 10 }}>
        In the tag menu
      </div>
      <KeyTable rows={TAG_KEYS} />
      <h3 className="section-title glossary-title">Glossary</h3>
      <Glossary />
    </Modal>
  );
}
