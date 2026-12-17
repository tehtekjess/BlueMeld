import { useContext, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { QueryClient } from "@tanstack/react-query";
import { api, ApiError, ARCHIVED_EVENT, beginSignOut, HTTP_STATUS, setCsrf } from "./api";
import type { AppKey, Labels, Me } from "./types";
import { applyStoredTheme } from "./theme";
import { endLiveSession } from "./live";
import { setInternalDomains } from "./observables/classify";
import { registerCustomTypes } from "./observables/labels";
import { MeContext, MeProvider } from "./MeProvider";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { LoadError } from "./ui/LoadError";

/** How long fetched data counts as fresh before a remount or a window focus refetches it. */
const QUERY_STALE_MS = 5_000;
/** How many times a failed query is retried, unless the failure is the client's (a 4xx). */
const QUERY_RETRIES = 2;

function useMeContext(hook: string): { me: Me; refresh: () => Promise<void> } {
  const ctx = useContext(MeContext);
  if (!ctx) throw new Error(`${hook} outside MeProvider`);
  return ctx;
}

/** The signed-in user. Throws outside MeProvider. */
export function useMe(): Me {
  return useMeContext("useMe").me;
}

/** Reload the signed-in user, after a change to the organization or to the user. */
export function useRefreshMe(): () => Promise<void> {
  return useMeContext("useRefreshMe").refresh;
}

/** The organization's names for its roles and things (`labels.intel_cell`, …). */
export function useLabels(): Labels {
  return useMe().org.labels;
}

/** The roles a person holds in a workspace (`Me.workspaces[].roles`), as the backend names them (`Role`). */
export const WORKSPACE_ROLE = Object.freeze({ investigator: "investigator", lead: "lead" } as const);
/** A role a person holds in a workspace. */
export type WorkspaceRole = (typeof WORKSPACE_ROLE)[keyof typeof WORKSPACE_ROLE];

/** Whether the signed-in user leads workspace `wsId`; false for a workspace they are not in. */
export function useIsWorkspaceLead(wsId: string): boolean {
  const roles = useMe().workspaces.find((w) => w.id === wsId)?.roles ?? [];
  return roles.includes(WORKSPACE_ROLE.lead);
}

/** A 4xx won't change on retry; a network error or a 5xx may. */
function isClientError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("status" in error)) return false;
  const { status } = error;
  return typeof status === "number" && status >= HTTP_STATUS.badRequest && status < HTTP_STATUS.serverError;
}

/** The data cache every bundle shares. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: QUERY_STALE_MS,
      refetchOnWindowFocus: true,
      retry: (failureCount, error: unknown) => failureCount < QUERY_RETRIES && !isClientError(error),
    },
  },
});

/** Where each area's bundle is served. */
export const APP_PATHS: Record<AppKey, string> = {
  investigator: "/app/",
  intel: "/intel/",
  management: "/management/",
  gold: "/gold/",
  admin: "/admin/",
};

/** Each area's name, in the organization's labels. */
export const APP_NAMES: Record<AppKey, (l: Record<string, string>) => string> = {
  investigator: (l) => l.workspaces || "Workspaces",
  intel: (l) => l.intel_cell || "Intel cell",
  management: (l) => l.management || "Management",
  gold: (l) => l.gold || "Gold team",
  admin: () => "Admin",
};

/** Take a freshly loaded user (its CSRF token, custom types and internal domains), and the user state's next value:
 * the same object when nothing changed, so a look that finds nothing new re-renders nothing. */
function adopt(m: Me): (was: Me | null) => Me {
  setCsrf(m.csrf_token);
  registerCustomTypes(m.observable_types);
  setInternalDomains(m.org.internal_domains);
  return (was) => (was && JSON.stringify(was) === JSON.stringify(m) ? was : m);
}

/** Loads /v1/me, checks the user may open `app`, and provides it to the tree; loads it again when the window
 * regains focus or a change is refused because the incident is archived. */
export function AppRoot({ app, children }: { app: AppKey; children: ReactNode }): ReactElement {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = async (): Promise<void> => {
    try {
      setMe(adopt(await api.get<Me>("/me")));
    } catch (e) {
      // A 401 is handled by shared/api.ts, which sends the browser to the sign-in page.
      if (!(e instanceof ApiError && e.status === HTTP_STATUS.unauthorized)) setError(e);
    }
  };
  const retry = (): void => {
    setError(null);
    void load(); // load shows its own errors
  };
  useEffect(() => {
    applyStoredTheme();
    void load(); // load shows its own errors
  }, []);
  useEffect(() => {
    // Another session may archive or unarchive the incident (SPEC 2.20): look again when the window regains
    // focus, and at once when a change is refused as archived. A failed look is not shown: the page keeps the
    // user it has, and its own next request says what is wrong.
    const lookAgain = (): void => {
      void api.get<Me>("/me").then(
        (m) => setMe(adopt(m)),
        () => undefined,
      );
    };
    window.addEventListener("focus", lookAgain);
    window.addEventListener(ARCHIVED_EVENT, lookAgain);
    return () => {
      window.removeEventListener("focus", lookAgain);
      window.removeEventListener(ARCHIVED_EVENT, lookAgain);
    };
  }, []);

  if (error !== null)
    return (
      <div className="loading-page">
        <LoadError error={error} title="Could not load your account" onRetry={retry} />
      </div>
    );
  if (!me)
    return (
      <div className="loading-page">
        <div className="spinner" /> Loading…
      </div>
    );
  if (!me.apps.includes(app)) {
    const first = me.apps[0];
    if (first) window.location.replace(APP_PATHS[first]);
    return <div className="loading-page">You do not have access to this area.</div>;
  }
  return (
    <MeProvider me={me} refresh={load} client={queryClient}>
      <ErrorBoundary>{children}</ErrorBoundary>
    </MeProvider>
  );
}

/** Sign out, then go to the sign-in page whether or not the server answered. The live-update stream
 * ends in every tab of the browser, since they share the session. */
export async function logout(): Promise<void> {
  beginSignOut();
  try {
    await api.post("/auth/logout");
  } finally {
    endLiveSession();
    window.location.href = "/";
  }
}
