// Values shared across the investigator bundle. HTTP statuses come from `HTTP_STATUS` in @shared/api.

// How long fetched data counts as fresh (TanStack Query `staleTime`) before a mount or a window
// focus refetches it. Live messages invalidate the lists that change while people work.
/** Systems: other analysts add and merge them all the time. */
export const STALE_SYSTEMS_MS = 15_000;
/** Lists that change a few times a day: workspaces, threat actors, COP releases, subnets, the
 * link chart, the known-value index. */
export const STALE_LIST_MS = 60_000;
/** Configuration an administrator edits: action types, template resolution (five minutes). */
export const STALE_CONFIG_MS = 300_000;
/** Reference catalogues: ATT&CK techniques and TTP templates (ten minutes). */
export const STALE_CATALOG_MS = 600_000;
/** The ATT&CK tactics, fixed for a release of the matrix (an hour). */
export const STALE_TACTICS_MS = 3_600_000;
