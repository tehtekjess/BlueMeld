// Test helpers for the Management screens: the recorded Management user and samples, typed as the
// API types, the toast region, and a stand-in for the network canvas (it draws with SVG and d3).
import { screen } from "@testing-library/react";
import type { CanvasOptions } from "@shared/map/NetworkCanvas";
import type { ManagementInvestigation, Me, VersionDetail } from "@shared/types";
import meManagement from "../test/fixtures/api/me-management.json";
import investigation from "../test/fixtures/api/management-investigation.json";
import version from "../test/fixtures/api/management-version.json";

export const me = meManagement as unknown as Me;
export const recordedVersion = version as unknown as VersionDetail;
export const recordedInvestigation = investigation as unknown as ManagementInvestigation;

/** The corner where toasts appear (MeProvider mounts it). */
export const toasts = (): HTMLElement => screen.getByRole("status");

/** The recorded user with the organization's labels changed. */
export function withLabels(labels: Readonly<Record<string, string>>): Me {
  return { ...me, org: { ...me.org, labels: { ...me.org.labels, ...labels } } };
}

/** A network canvas that draws nothing and records the calls made to it. Use it with
 * `vi.mock("@shared/map/NetworkCanvas", async () => ({ NetworkCanvas: (await import("./managementTestKit")).FakeCanvas }))`. */
export class FakeCanvas {
  static instances: FakeCanvas[] = [];
  opts: CanvasOptions;
  calls: { method: string; args: unknown[] }[] = [];
  constructor(_host: HTMLElement, opts: CanvasOptions) {
    this.opts = opts;
    FakeCanvas.instances.push(this);
    return new Proxy(this, {
      get: (target, key): unknown => {
        if (key in target) return Reflect.get(target, key);
        return (...args: unknown[]) => {
          target.calls.push({ method: String(key), args });
          return key === "animateEdge" ? Promise.resolve() : undefined;
        };
      },
    });
  }

  /** The methods called on this canvas, by name. */
  called(method: string): unknown[][] {
    return this.calls.filter((c) => c.method === method).map((c) => c.args);
  }
}
