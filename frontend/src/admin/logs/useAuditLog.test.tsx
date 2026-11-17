import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { mockApi, nth, type ApiCall } from "../../test/render";
import audit from "../../test/fixtures/api/admin-audit.json";
import type { AuditRow } from "../data";
import { NO_AUDIT_FILTERS, useAuditLog } from "./useAuditLog";

const rows = audit as AuditRow[];
const newest = nth(rows, 0);
const versionEntry: AuditRow = { ...newest, id: 2, action: "version.created" };
/** What Load older returns for the unfiltered list. */
const olderUnfiltered: AuditRow[] = [{ ...newest, id: 1, action: "org.created" }];
const byVersion = { ...NO_AUDIT_FILTERS, action: "version." };

/** A reply the test sends when it chooses. */
function held<T>(value: T) {
  let release: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => (release = resolve));
  return { answer: async () => (await reached, value), release: () => release() };
}

describe("Audit log: the latest load wins", () => {
  it("keeps the filtered list when older entries for the old filters arrive after it (regression: Load older raced a filter change)", async () => {
    const older = held(olderUnfiltered);
    mockApi({
      "GET /admin/audit": (call: ApiCall) => (call.query.get("before") ? older.answer() : [versionEntry]),
    });
    const log = renderHook(() => useAuditLog());
    let loadingOlder!: Promise<void>;
    act(() => {
      loadingOlder = log.result.current.load(NO_AUDIT_FILTERS, newest.id);
    });
    await act(() => log.result.current.load(byVersion));

    await act(async () => {
      older.release();
      await loadingOlder;
    });

    expect(log.result.current.rows).toEqual([versionEntry]);
    expect(log.result.current.filters).toEqual(byVersion);
    expect(log.result.current.loading).toBe(false);
  });

  it("shows the newest filters' entries when an earlier filter's answer arrives last (regression: the slower request won)", async () => {
    const unfiltered = held(rows);
    mockApi({
      "GET /admin/audit": (call: ApiCall) => (call.query.get("action") ? [versionEntry] : unfiltered.answer()),
    });
    const log = renderHook(() => useAuditLog());
    let first!: Promise<void>;
    act(() => {
      first = log.result.current.load(NO_AUDIT_FILTERS);
    });
    await act(() => log.result.current.load(byVersion));

    await act(async () => {
      unfiltered.release();
      await first;
    });

    expect(log.result.current.rows).toEqual([versionEntry]);
  });

  it("keeps showing Loading until the newest load has answered (regression: an earlier load ending cleared it)", async () => {
    const filtered = held([versionEntry]);
    mockApi({
      "GET /admin/audit": (call: ApiCall) => (call.query.get("action") ? filtered.answer() : rows),
    });
    const log = renderHook(() => useAuditLog());
    let latest!: Promise<void>;
    let first!: Promise<void>;
    act(() => {
      first = log.result.current.load(NO_AUDIT_FILTERS);
      latest = log.result.current.load(byVersion);
    });

    await act(() => first);

    expect(log.result.current.loading).toBe(true);
    await act(async () => {
      filtered.release();
      await latest;
    });
    expect(log.result.current.loading).toBe(false);
    expect(log.result.current.rows).toEqual([versionEntry]);
  });
});
