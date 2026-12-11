import { Fragment, useId, useRef, type ReactElement, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Button } from "./Button";
import { Menu, type MenuPlacement } from "./Menu";

/** One thing a menu offers. */
export interface MenuAction {
  label: string;
  onPick: () => void;
  /** In a group that holds one choice of several: whether it is the one chosen now. */
  chosen?: boolean;
}

/** Actions that belong together, with a rule between them and the next ones. */
export interface MenuActions {
  /** A heading over them, which also says it before each one's name ("Priority: High"). */
  label?: string;
  actions: readonly MenuAction[];
}

export interface ActionMenuProps {
  /** The button that opens it. */
  button: {
    /** What it shows: words, or an icon alone (then `label` names it). */
    content?: ReactNode;
    icon?: ReactNode;
    /** Its accessible name, where what it shows doesn't say enough. */
    label?: string;
    /** The id of what the actions are for, where a page has several of these menus. */
    describedBy?: string;
    variant?: "primary" | "ghost" | "default";
    size?: "sm" | "md";
  };
  /** The actions, in groups; a group with none is left out. */
  groups: readonly MenuActions[];
  align?: "left" | "right";
  placement?: MenuPlacement;
  width?: number;
}

/** A button that opens a menu of actions. Picking one closes the menu and gives the focus back to the button first, so
 * a dialog it opens gives the focus back there too. */
export function ActionMenu({ button, groups, align, placement, width }: ActionMenuProps): ReactElement {
  const opener = useRef<HTMLButtonElement | null>(null);
  const shown = groups.filter((g) => g.actions.length > 0);
  return (
    <Menu
      align={align}
      placement={placement}
      width={width}
      trigger={(open, isOpen) => (
        <Button
          ref={opener}
          size={button.size}
          variant={button.variant}
          icon={button.icon}
          aria-label={button.label}
          aria-describedby={button.describedBy}
          aria-expanded={isOpen}
          onClick={open}
        >
          {button.content}
        </Button>
      )}
    >
      {(close) =>
        shown.map((g, i) => (
          <Fragment key={g.label ?? i}>
            {i > 0 && <hr />}
            <Group
              group={g}
              onPick={(a) => {
                close();
                opener.current?.focus();
                a.onPick();
              }}
            />
          </Fragment>
        ))
      }
    </Menu>
  );
}

function Group({ group, onPick }: { group: MenuActions; onPick: (a: MenuAction) => void }): ReactElement {
  const headingId = useId();
  return (
    <div role={group.label ? "group" : undefined} aria-labelledby={group.label ? headingId : undefined}>
      {group.label && (
        <div className="menu-label" id={headingId}>
          {group.label}
        </div>
      )}
      {group.actions.map((a) => (
        <Item key={a.label} action={a} group={group.label} onPick={() => onPick(a)} />
      ))}
    </div>
  );
}

/** Words longer than this may not fit a menu, which cuts them: their tooltip holds the whole. */
const LONG_CHARS = 40;

function Item({ action, group, onPick }: { action: MenuAction; group: string | undefined; onPick: () => void }) {
  const { label, chosen } = action;
  return (
    <button type="button" aria-pressed={chosen} onClick={onPick}>
      {chosen !== undefined && <span className="menu-mark">{chosen && <Check size={14} aria-hidden />}</span>}
      <span className="menu-words" title={label.length > LONG_CHARS ? label : undefined}>
        {group && <span className="sr-only">{group}: </span>}
        {label}
      </span>
    </button>
  );
}
