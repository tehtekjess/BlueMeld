import { useRef, type ReactElement } from "react";
import { ChevronDown } from "lucide-react";
import type { TermId } from "../glossary";
import { cx } from "./cx";
import { Menu } from "./Menu";
import { fitTabs, useFitMeasures } from "./tabFit";
import { useTermTip } from "./useTermTip";

export interface TabItem<T extends string> {
  value: T;
  label: string;
  count?: number;
  /** The glossary term the tab holds: its meaning shows on hover and focus. */
  term?: TermId;
}

export interface TabsProps<T extends string> {
  value: T;
  tabs: TabItem<T>[];
  onChange: (v: T) => void;
  /** "menu": the tabs that don't fit the strip's width go into a More menu at its end, and the open tab always
   * stays on the strip. Without it the strip is as wide as its tabs. */
  overflow?: "menu";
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
export function Tabs<T extends string>(props: TabsProps<T>): ReactElement {
  if (props.overflow === "menu") return <FittingTabs {...props} />;
  const { value, tabs, onChange } = props;
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <TabButton key={t.value} t={t} active={t.value === value} onPick={onChange} />
      ))}
    </div>
  );
}

/** A strip that keeps to its width: the tabs that fit, then More with the rest. */
function FittingTabs<T extends string>({ value, tabs, onChange }: TabsProps<T>): ReactElement {
  const wrap = useRef<HTMLDivElement | null>(null);
  const ruler = useRef<HTMLDivElement | null>(null);
  const m = useFitMeasures(wrap, ruler, tabs.map((t) => `${t.value}:${t.count ?? ""}`).join("|"));
  const active = tabs.findIndex((t) => t.value === value);
  const shown = m ? fitTabs({ ...m, active }) : tabs.map((_, i) => i);
  const hidden = tabs.filter((_, i) => !shown.includes(i));
  // picked by keyboard, the focus follows to the tab; picked by mouse it stays put, so the tab's term doesn't pop up
  const pick = (v: T, byKeyboard: boolean): void => {
    onChange(v);
    if (byKeyboard)
      requestAnimationFrame(() =>
        wrap.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(),
      );
  };
  return (
    <div className="tabs-fit" ref={wrap}>
      <div className="tabs" role="tablist">
        {tabs.map((t, i) =>
          shown.includes(i) ? <TabButton key={t.value} t={t} active={i === active} onPick={onChange} /> : null,
        )}
      </div>
      {hidden.length > 0 && <MoreTabs hidden={hidden} onPick={pick} />}
      <div className="tabs-ruler-box" aria-hidden>
        <div className="tabs tabs-ruler" ref={ruler}>
          {tabs.map((t) => (
            <span key={t.value} className="tab">
              {t.label}
              {t.count !== undefined && <span className="badge">{t.count}</span>}
            </span>
          ))}
          <span className="tab">
            More <ChevronDown size={14} />
          </span>
        </div>
      </div>
    </div>
  );
}

/** More, and the tabs that didn't fit, each with its count; picking one opens it on the strip. */
function MoreTabs<T extends string>({
  hidden,
  onPick,
}: {
  hidden: TabItem<T>[];
  onPick: (v: T, byKeyboard: boolean) => void;
}): ReactElement {
  return (
    <Menu
      align="right"
      trigger={(open, isOpen) => (
        <button
          type="button"
          className="tab tabs-more"
          aria-label={`More tabs: ${hidden.map((t) => t.label).join(", ")}`}
          aria-haspopup="true"
          aria-expanded={isOpen}
          onClick={open}
        >
          More <ChevronDown size={14} aria-hidden />
        </button>
      )}
    >
      {(close) =>
        hidden.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={(e) => {
              close();
              onPick(t.value, e.detail === 0); // a click from Enter or Space has no count
            }}
          >
            <span className="grow">{t.label}</span>
            {t.count !== undefined && <span className="badge">{t.count}</span>}
          </button>
        ))
      }
    </Menu>
  );
}
