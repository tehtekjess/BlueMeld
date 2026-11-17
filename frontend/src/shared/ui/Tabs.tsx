import type { ReactElement, ReactNode } from "react";
import type { TermId } from "../glossary";
import { cx } from "./cx";
import { useTermTip } from "./useTermTip";

export interface TabItem<T extends string> {
  value: T;
  label: ReactNode;
  count?: number;
  /** The glossary term the tab holds: its meaning shows on hover and focus. */
  term?: TermId;
}

function TabButton<T extends string>({
  t,
  active,
  onPick,
}: {
  t: TabItem<T>;
  active: boolean;
  onPick: (v: T) => void;
}): ReactElement {
  const tip = useTermTip(t.term);
  return (
    <>
      <button
        type="button"
        className={cx("tab", active && "active")}
        onClick={() => onPick(t.value)}
        role="tab"
        aria-selected={active}
        {...tip.trigger}
      >
        {t.label}
        {t.count !== undefined && <span className="badge">{t.count}</span>}
      </button>
      {tip.tooltip}
    </>
  );
}

/** Tabs, each with an optional count badge and glossary term. */
export function Tabs<T extends string>({
  value,
  tabs,
  onChange,
}: {
  value: T;
  tabs: TabItem<T>[];
  onChange: (v: T) => void;
}): ReactElement {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <TabButton key={t.value} t={t} active={t.value === value} onPick={onChange} />
      ))}
    </div>
  );
}
