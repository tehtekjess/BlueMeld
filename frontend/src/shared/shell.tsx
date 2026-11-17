import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Camera, ChevronDown, LayoutGrid, LogOut, Monitor, Moon, Sun, Wifi, WifiOff } from "lucide-react";
import { AdvancedToolsSwitch } from "./AdvancedToolsSwitch";
import { ArchivedBanner } from "./ArchivedBanner";
import { APP_NAMES, APP_PATHS, logout, useMe } from "./auth";
import { Logo } from "./Logo";
import { ProfilePictureDialog } from "./ProfilePictureDialog";
import { applyTheme, storedTheme, type Theme } from "./theme";
import { Avatar } from "./ui/Avatar";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { Menu } from "./ui/Menu";
import { Tlp } from "./ui/Tlp";
import { onLiveStatus } from "./live";
import type { AppKey } from "./types";

/** One link in the top navigation; `count` shows as a badge when it isn't zero. */
export interface NavItem {
  to: string;
  label: ReactNode;
  icon?: ReactNode;
  count?: number;
  end?: boolean;
}

/** The theme button steps through the themes in this order. */
const NEXT_THEME: Readonly<Record<Theme, Theme>> = { system: "dark", dark: "light", light: "system" };

function LiveDot(): ReactElement {
  const [ok, setOk] = useState(true);
  useEffect(() => {
    const off = onLiveStatus(setOk);
    return () => {
      off();
    };
  }, []);
  return (
    <span
      className="row faint small"
      title={ok ? "Live updates connected" : "Live updates reconnecting; polling meanwhile"}
    >
      {ok ? <Wifi size={14} /> : <WifiOff size={14} color="var(--warn)" />}
    </span>
  );
}

function ThemeIcon({ theme }: { theme: Theme }): ReactElement {
  if (theme === "dark") return <Moon size={15} />;
  if (theme === "light") return <Sun size={15} />;
  return <Monitor size={15} />;
}

function ThemeButton(): ReactElement {
  const [theme, setTheme] = useState<Theme>(storedTheme());
  const cycle = (): void => {
    const next = NEXT_THEME[theme];
    setTheme(next);
    applyTheme(next);
  };
  return (
    <button className="btn btn-ghost btn-sm" onClick={cycle} title={`Theme: ${theme}`}>
      <ThemeIcon theme={theme} />
    </button>
  );
}

/** Links to the other areas the user may open, marking this one. */
function AreaSwitcher({ app }: { app: AppKey }): ReactElement {
  const me = useMe();
  const labels = me.org.labels;
  return (
    <Menu
      align="right"
      trigger={(open) => (
        <button className="btn btn-ghost btn-sm" onClick={open} title="Switch area">
          <LayoutGrid size={15} />
        </button>
      )}
    >
      {() => (
        <>
          <div className="menu-label">Switch to</div>
          {me.apps.map((a) => (
            <a key={a} href={APP_PATHS[a]}>
              {APP_NAMES[a](labels)}
              {a === app && <span className="faint small">(here)</span>}
            </a>
          ))}
        </>
      )}
    </Menu>
  );
}

/** The user's avatar, opening who they are, their clearance and organization, the Show advanced tools
 * switch, their profile picture, and Sign out. */
function UserMenu(): ReactElement {
  const me = useMe();
  const [pictureOpen, setPictureOpen] = useState(false);
  return (
    <>
      <Menu
        align="right"
        width={240}
        trigger={(open) => (
          <button className="btn btn-ghost btn-sm" onClick={open} style={{ gap: 6 }}>
            <Avatar id={me.user.id} name={me.user.name} size={22} />
            <ChevronDown size={14} />
          </button>
        )}
      >
        {(close) => (
          <>
            <div style={{ padding: "8px 10px" }}>
              <div style={{ fontWeight: 650 }}>{me.user.name}</div>
              <div className="small muted">{me.user.email}</div>
              <div className="row small" style={{ marginTop: 6 }}>
                <span className="muted">Clearance</span> <Tlp tlp={me.user.tlp_clearance} />
              </div>
              <div className="small muted" style={{ marginTop: 4 }}>
                {me.org.name}
              </div>
            </div>
            <hr />
            <AdvancedToolsSwitch />
            <button
              onClick={() => {
                close();
                setPictureOpen(true);
              }}
            >
              <Camera size={15} /> Profile picture…
            </button>
            <button onClick={logout}>
              <LogOut size={15} /> Sign out
            </button>
          </>
        )}
      </Menu>
      {pictureOpen && <ProfilePictureDialog onClose={() => setPictureOpen(false)} />}
    </>
  );
}

/** The page frame every area shares: brand, navigation, live status, area switcher, theme and user menus, and
 * the banner of an archived incident. */
export function AppShell({
  app,
  nav,
  right,
  children,
  subtitle,
}: {
  app: AppKey;
  nav: NavItem[];
  right?: ReactNode;
  children: ReactNode;
  subtitle?: ReactNode;
}): ReactElement {
  const me = useMe();
  const location = useLocation();
  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href={APP_PATHS[app]} style={{ textDecoration: "none" }}>
          <Logo />
          <span>BlueMeld</span>
          <span className="app-name">{APP_NAMES[app](me.org.labels)}</span>
        </a>
        {subtitle}
        <nav className="topnav" aria-label="Main">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? "active" : "")}>
              {n.icon}
              {n.label}
              {!!n.count && <span className="count">{n.count}</span>}
            </NavLink>
          ))}
        </nav>
        <span className="spacer" />
        {right}
        <LiveDot />
        {me.apps.length > 1 && <AreaSwitcher app={app} />}
        <ThemeButton />
        <UserMenu />
      </header>
      {me.org.archived_at && <ArchivedBanner archivedAt={me.org.archived_at} />}
      <main className="main">
        <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>
      </main>
    </div>
  );
}
