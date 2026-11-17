import { describe, expect, it } from "vitest";
import recorded from "../../test/fixtures/api/workspace-cop-releases.json";
import { nth } from "../../test/render";
import type { WorkspaceRelease } from "@shared/types";
import { dismissKey, needsImport, pendingSummary } from "./releases";

/** The recorded release (imported, nothing pending), with some fields changed. */
const release = (over: Partial<WorkspaceRelease> = {}): WorkspaceRelease => ({
  ...(nth(recorded, 0) as WorkspaceRelease),
  ...over,
});
const pending = (n: number, changed: number) => ({ new: n, changed, same: 3 });
const imported = nth(recorded, 0).imported_at;

describe("COP release status", () => {
  it.each<[string, Partial<WorkspaceRelease>, boolean]>([
    ["imported with nothing pending", {}, false],
    ["never imported", { imported_at: null, pending: pending(0, 0) }, true],
    ["never imported and not compared", { imported_at: null, pending: null }, true],
    ["imported, one new system since", { imported_at: imported, pending: pending(1, 0) }, true],
    ["imported, one changed system since", { imported_at: imported, pending: pending(0, 1) }, true],
    ["imported, not compared", { imported_at: imported, pending: null }, false],
  ])("a release %s needs an import: %s", (_case, over, needed) => {
    expect(needsImport(release(over))).toBe(needed);
  });

  it.each<[Partial<WorkspaceRelease>, string]>([
    [{ pending: null }, "not imported yet"],
    [{ pending: pending(0, 0) }, "nothing new; not imported yet"],
    [{ pending: pending(3, 0) }, "3 new"],
    [{ pending: pending(0, 1) }, "1 changed"],
    [{ pending: pending(3, 1) }, "3 new, 1 changed"],
  ])("summarises %j as %j", (over, summary) => {
    expect(pendingSummary(release(over))).toBe(summary);
  });

  it("keys a dismissal by the release and what it would bring", () => {
    const r = release({ pending: pending(2, 1) });

    expect(dismissKey(r)).toBe(`bluemeld.cop.dismiss.${r.id}.2.1`);
  });

  it("keys a dismissal of a release that was never compared apart from one with nothing pending", () => {
    expect(dismissKey(release({ pending: null }))).not.toBe(dismissKey(release({ pending: pending(0, 0) })));
  });

  it("brings a dismissed release back when it has more to import", () => {
    expect(dismissKey(release({ pending: pending(1, 0) }))).not.toBe(dismissKey(release({ pending: pending(2, 0) })));
  });
});
