// Test setup for component tests: jest-dom matchers, cleanup, and the browser APIs jsdom lacks.
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

type Listener = (e: MessageEvent) => void;

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  readyState = 0;
  onopen: ((e: Event) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessage: Listener | null = null;
  private listeners = new Map<string, Listener[]>();
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((f) => f !== fn),
    );
  }
  /** Deliver a server-sent event to the page (for tests of live updates). */
  emit(type: string, data: unknown): void {
    const e = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const fn of this.listeners.get(type) ?? []) fn(e);
    if (type === "message") this.onmessage?.(e);
  }
  close(): void {
    this.readyState = 2;
  }
}

const noop = (): void => undefined;

class FakeResizeObserver {
  observe = noop;
  unobserve = noop;
  disconnect = noop;
}

function fakeMatchMedia(query: string): MediaQueryList {
  return {
    matches: false,
    media: query,
    onchange: null,
    addListener: noop,
    removeListener: noop,
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: () => false,
  };
}

/** Give `target` a stand-in for `name` when jsdom doesn't implement it (the DOM types say it always exists). */
function stubMissing(target: object, name: string, value: unknown): void {
  if (!Reflect.get(target, name)) Reflect.set(target, name, value);
}

Object.assign(globalThis, { EventSource: FakeEventSource, ResizeObserver: FakeResizeObserver });
// Node's BroadcastChannel reaches across the test process. Without one, each rendered page holds its
// own live-update stream, as a lone tab does; shared/liveHub.test.ts gives its tabs a fake (test/tabs.ts).
Reflect.deleteProperty(globalThis, "BroadcastChannel");
stubMissing(window, "matchMedia", fakeMatchMedia);
stubMissing(Element.prototype, "scrollIntoView", noop);
stubMissing(Element.prototype, "scrollTo", noop);
stubMissing(URL, "createObjectURL", () => "blob:test");
stubMissing(URL, "revokeObjectURL", noop);

export { FakeEventSource };
