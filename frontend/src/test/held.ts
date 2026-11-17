// A mocked route whose answers wait for the test, to put two saves in flight at once and answer them
// in any order:
//
//   const patch = held();
//   const api = mockApi({ "PATCH /evidence/:id": patch.handler });
//   … two changes …
//   patch.release(1); patch.release(0);   // the second request is answered first
import type { ApiCall } from "./render";

export interface Held {
  /** The route handler to give `mockApi`. */
  handler: (call: ApiCall) => Promise<unknown>;
  /** The requests that reached the route, answered or not, in arrival order. */
  calls: ApiCall[];
  /** Answer request `i` (in arrival order) with `answer`, or with the route's default answer. */
  release: (i: number, answer?: unknown) => void;
  /** How many requests are still waiting for an answer. */
  waiting: () => number;
}

/** A route that answers each request with `answer` (JSON or a `reply()`) once the test releases it. */
export function held(answer: unknown = {}): Held {
  const calls: ApiCall[] = [];
  const answers: ((v: unknown) => void)[] = [];
  const open = new Set<number>();
  return {
    calls,
    handler: (call) =>
      new Promise((resolve) => {
        open.add(calls.length);
        calls.push(call);
        answers.push(resolve);
      }),
    release: (i, value = answer) => {
      const resolve = answers[i];
      if (!resolve || !open.has(i)) throw new Error(`No request ${i} is waiting: ${calls.length} arrived`);
      open.delete(i);
      resolve(value);
    },
    waiting: () => open.size,
  };
}
