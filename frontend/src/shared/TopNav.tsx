// The top bar's navigation: the links that fit the bar, then More with the rest (the kit's Tabs do the same), so the
// bar never scrolls and no link is cut off. The link for the page that is open always stays on the bar.
import { useRef, type ReactElement } from "react";
import { NavLink, matchPath, useLocation } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import type { NavItem } from "./shell";
import { Menu } from "./ui/Menu";
import { fitTabs, useFitMeasures } from "./ui/tabFit";

function nameOf(n: NavItem): string {
  return typeof n.label === "string" ? n.label : "";
}

function NavItemLink({ n, onPick }: { n: NavItem; onPick?: () => void }): ReactElement {
  return (
    <NavLink to={n.to} end={n.end} className={({ isActive }) => (isActive ? "active" : "")} onClick={onPick}>
      {n.icon}
      {n.label}
      {!!n.count && <span className="count">{n.count}</span>}
    </NavLink>
  );
}

/** The main navigation of an area: as many links as fit, in order, the open page's always among them; the rest
 * under More, which carries their counts. */
export function TopNav({ nav }: { nav: NavItem[] }): ReactElement {
  const { pathname } = useLocation();
  const wrap = useRef<HTMLElement | null>(null);
  const ruler = useRef<HTMLDivElement | null>(null);
  const m = useFitMeasures(wrap, ruler, nav.map((n) => `${n.to}:${n.count ?? ""}`).join("|"));
  const active = nav.findIndex((n) => matchPath({ path: n.to, end: !!n.end }, pathname) !== null);
  const shown = m ? fitTabs({ ...m, active }) : nav.map((_, i) => i);
  const hidden = nav.filter((_, i) => !shown.includes(i));
  // More is measured with every link's count, the most it can carry, so the links beside it leave room for its count
  const allCounts = nav.reduce((sum, n) => sum + (n.count ?? 0), 0);
  return (
    <nav className="topnav" aria-label="Main" ref={wrap}>
      {nav.map((n, i) => (shown.includes(i) ? <NavItemLink key={n.to} n={n} /> : null))}
      {hidden.length > 0 && <MoreLinks hidden={hidden} />}
      <div className="topnav-ruler-box" aria-hidden>
        <div className="topnav-ruler" ref={ruler}>
          {nav.map((n) => (
            <span key={n.to} className="topnav-item">
              {n.icon}
              {n.label}
              {!!n.count && <span className="count">{n.count}</span>}
            </span>
          ))}
          <span className="topnav-item">
            More <ChevronDown size={14} />
            {allCounts > 0 && <span className="count">{allCounts}</span>}
          </span>
        </div>
      </div>
    </nav>
  );
}

function MoreLinks({ hidden }: { hidden: NavItem[] }): ReactElement {
  const count = hidden.reduce((sum, n) => sum + (n.count ?? 0), 0);
  return (
    <Menu
      align="right"
      trigger={(open, isOpen) => (
        <button
          type="button"
          className="topnav-more"
          aria-label={`More: ${hidden.map(nameOf).join(", ")}`}
          aria-haspopup="true"
          aria-expanded={isOpen}
          onClick={open}
        >
          More <ChevronDown size={14} aria-hidden />
          {count > 0 && <span className="count">{count}</span>}
        </button>
      )}
    >
      {(close) => (
        <div className="topnav-menu">
          {hidden.map((n) => (
            <NavItemLink key={n.to} n={n} onPick={close} />
          ))}
        </div>
      )}
    </Menu>
  );
}
