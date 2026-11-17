// Running a card's action from the stream: one toast on success, one on failure.
import { toast, toastError } from "@shared/toast";

/** Run `fn`; then say `done` (if given) and refresh the board (`changed`), settling once it has
 * reloaded. A failure is shown as a toast and nothing is refreshed. */
export async function runCardAction(
  changed: () => Promise<void>,
  fn: () => Promise<unknown>,
  done?: string,
): Promise<void> {
  try {
    await fn();
    if (done) toast(done);
    await changed();
  } catch (e) {
    toastError(e);
  }
}
