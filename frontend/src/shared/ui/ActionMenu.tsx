import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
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
    /** What was picked is still under way: it shows a spinner, and is disabled until it ends. */
    busy?: boolean;
  };
  /** The actions, in groups; a group with none is left out. */
  groups: readonly MenuActions[];
  align?: "left" | "right";
  placement?: MenuPlacement;
  width?: number;
}

/** A button that opens a menu of actions. Picking one closes the menu and gives the focus back to the button first, so
 * a dialog it opens gives the focus back there too, and so does an action that keeps the button busy. */
export function ActionMenu({ button, groups, align, placement, width }: ActionMenuProps): ReactElement {
  const opener = useRef<HTMLButtonElement | null>(null);
  const picked = useFocusBackWhenDone(opener, button.busy);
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
          busy={button.busy}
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
                picked();
                a.onPick();
              }}
            />
          </Fragment>
        ))
      }
    </Menu>
  );
}

/** A browser takes the focus off a button while it is disabled, as a busy one is. Once the action picked is no longer
 * busy, the focus comes back to the button, unless something else has taken it meanwhile. An action that didn't make
 * the button busy as it was picked leaves it be when something else does later. Returns what a pick calls. */
function useFocusBackWhenDone(opener: RefObject<HTMLButtonElement | null>, busy: boolean | undefined): () => void {
  const picking = useRef(false);
  const busyNow = useRef(busy);
  useLayoutEffect(() => {
    busyNow.current = busy;
  }, [busy]);
  useEffect(() => {
    if (busy) return;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (picking.current && lost) opener.current?.focus();
    picking.current = false;
  }, [busy, opener]);
  return () => {
    picking.current = true;
    // a pick's own updates are drawn before the next task: by then, an action that keeps the button busy has made it so
    window.setTimeout(() => {
      if (!busyNow.current) picking.current = false;
    });
  };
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
