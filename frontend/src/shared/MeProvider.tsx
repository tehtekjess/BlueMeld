import { createContext, type ReactElement, type ReactNode } from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { ToastHost } from "./toast";
import type { Me } from "./types";

/** The signed-in user and a way to reload them; read through `useMe` and `useRefreshMe` (shared/auth.tsx). */
export const MeContext = createContext<{ me: Me; refresh: () => Promise<void> } | null>(null);

const keepMe = (): Promise<void> => Promise.resolve();

interface MeProviderProps {
  me: Me;
  /** Reloads the user; without it, a refresh keeps the user as given (tests). */
  refresh?: () => Promise<void>;
  client: QueryClient;
  children: ReactNode;
}

/** The user, data cache and toasts a bundle runs inside. AppRoot uses it; tests use it with a fake user. */
export function MeProvider({ me, refresh, client, children }: MeProviderProps): ReactElement {
  return (
    <MeContext.Provider value={{ me, refresh: refresh ?? keepMe }}>
      <QueryClientProvider client={client}>
        {children}
        <ToastHost />
      </QueryClientProvider>
    </MeContext.Provider>
  );
}
