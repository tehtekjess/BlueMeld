// The quick-action bar between the stream and the side pane: one button per shortcut. With advanced
// tools hidden it leaves out Adjacent and Link (both in the header's More menu) and the key hints.
import type { ReactElement, ReactNode } from "react";
import {
  CalendarPlus,
  Camera,
  ClipboardPaste,
  Crosshair,
  FileSearch,
  LifeBuoy,
  Lightbulb,
  Link2,
  Network,
  ShieldAlert,
  Sparkles,
  Tag,
} from "lucide-react";
import type { TermId } from "@shared/glossary";
import { KeyHint } from "@shared/ui/KeyHint";
import { useTermTip } from "@shared/ui/useTermTip";
import { useAdvancedTools } from "@shared/useAdvancedTools";
import type { Labels } from "@shared/types";
import type { Abilities } from "./abilities";
import type { ModalState } from "./modalState";

interface QuickAction {
  icon: ReactNode;
  label: string;
  /** The shortcut, as shown. */
  k: string;
  onClick: () => void;
  disabled: boolean;
  danger?: boolean;
  /** The bar's main action, drawn filled. */
  primary?: boolean;
  /** An advanced tool: left out while the person hides them (More offers it). */
  advanced?: boolean;
  /** The glossary term behind the button: its meaning shows beside the bar on hover and focus. */
  term?: TermId;
}

export interface QuickBarProps {
  can: Abilities;
  labels: Labels;
  adjacentCount: number;
  /** The card under the cursor (Ask Gold asks about it). */
  selectedCardId: string | null;
  onNote: () => void;
  onFile: () => void;
  onTag: () => void;
  onReportTtp: () => void;
  onModal: (m: ModalState) => void;
}

/** A button; one with a glossary term shows its label and key in the term's tip, instead of a native title. */
function QuickButton({ a }: { a: QuickAction }): ReactElement {
  const named = `${a.label} (${a.k})`;
  const tip = useTermTip(a.term, { placement: "side", heading: named });
  return (
    <>
      <button
        className={`qb${a.danger ? " qb-danger" : ""}${a.primary ? " qb-primary" : ""}`}
        onClick={a.onClick}
        disabled={a.disabled}
        title={tip.entry ? undefined : named}
        aria-label={a.label}
        {...tip.trigger}
      >
        {a.icon}
        <span className="qb-label">{a.label}</span>
        <KeyHint k={a.k} className="qb-key" />
      </button>
      {tip.tooltip}
    </>
  );
}

/** The bar's buttons, in order; each is enabled exactly when its shortcut works. */
function quickActions(p: QuickBarProps): QuickAction[] {
  const { can, onModal } = p;
  return [
    {
      icon: <FileSearch size={17} />,
      label: "Add findings",
      k: "F",
      onClick: () => onModal({ t: "findings" }),
      disabled: !can.edit,
      primary: true,
    },
    { icon: <ClipboardPaste size={17} />, label: "Note or paste", k: "V", onClick: p.onNote, disabled: !can.post },
    {
      icon: <Camera size={17} />,
      label: "Screenshot or file",
      k: "S",
      onClick: p.onFile,
      disabled: !can.attach,
      term: "evidence",
    },
    {
      icon: <Tag size={17} />,
      label: "Tag selection",
      k: "I",
      onClick: p.onTag,
      disabled: !can.edit,
      term: "observable",
    },
    {
      icon: <CalendarPlus size={17} />,
      label: "Event",
      k: "E",
      onClick: () => onModal({ t: "event", draft: {} }),
      disabled: !can.edit,
      term: "event",
    },
    {
      icon: <Crosshair size={17} />,
      label: "Report as TTP",
      k: "⇧T",
      onClick: p.onReportTtp,
      disabled: !can.reportTtp,
      term: "ttp_report",
    },
    {
      icon: <Network size={17} />,
      label: `Adjacent (${p.adjacentCount})`,
      k: "N",
      onClick: () => onModal({ t: "adjacent" }),
      disabled: !can.adjacency,
      advanced: true,
      term: "adjacent",
    },
    {
      icon: <Lightbulb size={17} />,
      label: "Hypothesis",
      k: "H",
      onClick: () => onModal({ t: "hypothesis" }),
      disabled: !can.teamPost,
      term: "hypothesis",
    },
    {
      icon: <Sparkles size={17} />,
      label: "@coach",
      k: "C",
      onClick: () => onModal({ t: "coach" }),
      disabled: !can.coach,
    },
    {
      icon: <LifeBuoy size={17} />,
      label: `Ask ${p.labels.gold || "Gold"}`,
      k: "G",
      onClick: () => onModal({ t: "gold", cardId: p.selectedCardId }),
      disabled: !can.teamPost,
      term: "gold",
    },
    {
      icon: <ShieldAlert size={17} />,
      label: "Request action",
      k: "A",
      onClick: () => onModal({ t: "action" }),
      disabled: !can.raiseAction,
      danger: true,
      term: "action_request",
    },
    {
      icon: <Link2 size={17} />,
      label: "Link investigation",
      k: "L",
      onClick: () => onModal({ t: "link" }),
      disabled: !can.link,
      advanced: true,
    },
  ];
}

export function QuickBar(props: QuickBarProps): ReactElement {
  const advanced = useAdvancedTools();
  return (
    <nav className="quickbar" aria-label="Quick actions">
      {quickActions(props)
        .filter((a) => advanced || !a.advanced)
        .map((a) => (
          <QuickButton key={a.k} a={a} />
        ))}
    </nav>
  );
}
