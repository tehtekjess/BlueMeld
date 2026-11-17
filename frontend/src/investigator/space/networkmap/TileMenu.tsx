import { useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { ChevronsDownUp, ChevronsUpDown, RotateCcw } from "lucide-react";
import { plural } from "@shared/format";
import { drawnTilePart, type TileRef } from "@shared/map/canvasTiles";
import type { MapMenuState } from "./useMapMenu";

/** The tile menu's state: the subnet tile it is for, and where it opens. */
export type TileMenuState = Extract<MapMenuState, { kind: "tile" }>;

interface TileMenuProps {
  menu: TileMenuState;
  menuRef: RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onReset: () => void;
}

/** What had the focus when the menu opened (read while the menu first renders, before its first item takes the focus),
 * and the tile the menu is for. */
interface Opener {
  el: Element | null;
  tile: TileRef;
}

/** Give the focus back to what had it: the tile's label strip or summary, drawn again if the map was updated meanwhile
 * (it draws every tile afresh, so the part that had the focus may have left the page). */
function giveFocusBack({ el, tile }: Opener): void {
  const target = el && document.contains(el) ? el : drawnTilePart(document, tile);
  if (target instanceof HTMLElement || target instanceof SVGElement) target.focus();
}

/**
 * Take the focus to the menu's first item when it opens, and give it back to what had it when the menu closes, unless
 * the choice opens a dialog, which takes the focus itself: call the returned function first then. Both happen in one
 * effect, so they stay right when React runs it twice (strict mode, in development).
 */
function useMenuFocus(menuRef: RefObject<HTMLDivElement | null>, tile: TileRef): () => void {
  const [opener] = useState<Opener>(() => ({ el: document.activeElement, tile }));
  const giveBack = useRef(true);
  useEffect(() => {
    menuRef.current?.querySelector("button")?.focus();
    return () => {
      if (giveBack.current) giveFocusBack(opener);
    };
  }, [menuRef, opener]);
  return () => {
    giveBack.current = false;
  };
}

/** A subnet tile's menu (a right-click on its label strip, border or summary, or Enter on its strip): collapse or
 * expand the subnet, or put its systems back in the automatic layout. */
export function TileMenu({ menu, menuRef, onToggle, onReset }: TileMenuProps): ReactElement {
  const { tile } = menu;
  const name = tile.label || "Subnet without a name";
  const leaveFocus = useMenuFocus(menuRef, tile);
  return (
    <div
      className="menu"
      style={{ left: menu.x, top: menu.y }}
      ref={menuRef}
      role="menu"
      aria-label={`${name} actions`}
    >
      <div className="menu-label">{name}</div>
      <div className="menu-label small muted">{plural(tile.count, "system")}</div>
      <button onClick={onToggle}>
        {tile.collapsed ? <ChevronsUpDown size={12} /> : <ChevronsDownUp size={12} />}{" "}
        {tile.collapsed ? "Expand subnet" : "Collapse subnet"}
      </button>
      <button
        onClick={() => {
          leaveFocus(); // to the confirmation it opens
          onReset();
        }}
        title="Put its systems back in the automatic layout, for everyone"
      >
        <RotateCcw size={12} /> Reset this subnet
      </button>
    </div>
  );
}
