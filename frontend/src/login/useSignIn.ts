// State and actions of the sign-in page: the form's fields, the server's sign-in options, the
// session check on load, signing in and signing out.
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { api, errorText, setCsrf } from "@shared/api";
import { endLiveSession } from "@shared/live";
import { applyStoredTheme } from "@shared/theme";
import { useSubmit } from "@shared/ui/useSubmit";
import type { Me } from "@shared/types";
import { destination, go } from "./destination";

/** How this server lets people sign in (`GET /auth/config`). */
export interface AuthConfig {
  oidc: boolean;
  multi_org: boolean;
  /** Demo mode: the page lists the demo accounts. */
  demo: boolean;
  /** The server has no organization yet: the page shows "Set up BlueMeld" instead of the form (SPEC 7, "First-run
   * setup"). */
  setup: boolean;
}

/** What the page assumes when the server does not say: password sign-in, one organization, no demo, nothing to set
 * up. */
const PASSWORD_ONLY: AuthConfig = { oidc: false, multi_org: false, demo: false, setup: false };

/** Load the sign-in options. When that fails, the page falls back to password sign-in and keeps the
 * error, so it can say single sign-on may be missing and offer Try again. */
async function loadConfig(
  setConfig: Dispatch<SetStateAction<AuthConfig | null>>,
  setConfigError: (error: unknown) => void,
): Promise<void> {
  setConfigError(null);
  try {
    setConfig(await api.get<AuthConfig>("/auth/config"));
  } catch (e) {
    setConfig((c) => c ?? PASSWORD_ONLY);
    setConfigError(e);
  }
}

export interface SignIn {
  email: string;
  setEmail: (email: string) => void;
  password: string;
  setPassword: (password: string) => void;
  org: string;
  setOrg: (org: string) => void;
  busy: boolean;
  /** Why the last sign-in failed, as a sentence for the user. */
  error: string | null;
  config: AuthConfig | null;
  /** Why the sign-in options failed to load (the form then offers password sign-in only); null when
   * they loaded or are loading. */
  configError: unknown;
  /** Load the sign-in options again. */
  retryConfig: () => void;
  /** The signed-in user while they pick an area (or learn they have none); null shows the form. */
  me: Me | null;
  submit: (e: React.SubmitEvent<HTMLFormElement>) => Promise<void>;
  signOut: () => Promise<void>;
}

/** The current session's user, or null when nobody is signed in. Uses `fetch` directly because
 * `api` redirects a 401 to this very page. */
async function currentUser(): Promise<Me | null> {
  const r = await fetch("/v1/me", { credentials: "same-origin" });
  return r.ok ? ((await r.json()) as Me) : null;
}

/** Send a signed-in user on to `?next=` or their only area (`replace` when the session already
 * existed). Returns false when there is nowhere obvious to go, so they stay to pick an area. */
function sendOn(m: Me, replace: boolean): boolean {
  setCsrf(m.csrf_token);
  const to = destination(m, window.location.search);
  if (!to) return false;
  if (replace) go(to, true);
  else go(to);
  return true;
}

/** Sign-in page state. On mount it applies the stored theme, loads the sign-in options and, when a
 * session exists, sends the user on or keeps them here to pick an area. */
export function useSignIn(): SignIn {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [org, setOrg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [configError, setConfigError] = useState<unknown>(null);
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    applyStoredTheme();
    void loadConfig(setConfig, setConfigError); // keeps its own error
    currentUser()
      .then((m) => {
        if (m && !sendOn(m, true)) setMe(m);
      })
      // The session check failed (offline, server down): the form stays, and signing in reports the error.
      .catch(() => undefined);
  }, []);

  // One sign-in at a time: a second Enter while the first is under way (or navigating) posts nothing.
  const signIn = useSubmit(
    async () => {
      setError(null);
      const m = await api.post<Me>("/auth/login", { email, password, org: org || undefined });
      if (!sendOn(m, false)) setMe(m);
    },
    { onError: (err) => setError(errorText(err)) },
  );
  const submit = async (e: React.SubmitEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    await signIn.submit();
  };

  const signOut = async (): Promise<void> => {
    try {
      await api.post("/auth/logout");
    } catch {
      /* signed out either way */
    }
    endLiveSession(); // the browser's other tabs share the session
    setMe(null);
    setPassword("");
  };

  const retryConfig = (): void => void loadConfig(setConfig, setConfigError);

  return {
    email,
    setEmail,
    password,
    setPassword,
    org,
    setOrg,
    busy: signIn.busy,
    error,
    config,
    configError,
    retryConfig,
    me,
    submit,
    signOut,
  };
}
