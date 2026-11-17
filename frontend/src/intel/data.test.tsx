import { describe, expect, it } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockApi, nth, reply } from "../test/render";
import endorsed from "../test/fixtures/api/intel-action-requests-endorsed.json";
import questions from "../test/fixtures/api/intel-questions.json";
import queue from "../test/fixtures/api/intel-queue.json";
import { useActionRequests, useQuestionList, useReviewQueue } from "./data";

/** A fresh data cache for each hook, as a page has. */
function withCache(): (props: { children: ReactNode }) => ReactElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Cache({ children }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("Intel shared queries", () => {
  it("reads the review queue, held reports included", async () => {
    const api = mockApi({ "GET /intel/queue": queue });

    const { result } = renderHook(() => useReviewQueue(), { wrapper: withCache() });

    await waitFor(() => expect(result.current.data).toEqual(queue));
    expect(api.calls).toHaveLength(1);
  });

  it("reads the action requests in one status", async () => {
    const api = mockApi({ "GET /intel/action-requests": endorsed });

    const { result } = renderHook(() => useActionRequests("endorsed"), { wrapper: withCache() });

    await waitFor(() => expect(result.current.data).toEqual(endorsed));
    expect(nth(api.calls, 0).query.get("status")).toBe("endorsed");
  });

  it.each([
    // regression: any status went with no status, which the server reads as open ones only
    ["any status, for anyone", "", "", { status: "" }],
    ["open ones, for anyone", "open", "", { status: "open" }],
    ["any status, for the Intel cell", "", "intel", { status: "", for_kind: "intel" }],
    ["open ones, for the Intel cell", "open", "intel", { status: "open", for_kind: "intel" }],
  ])("reads the questions: %s", async (_which, status, forKind, query) => {
    const api = mockApi({ "GET /intel/questions": questions });

    const { result } = renderHook(() => useQuestionList(status, forKind), { wrapper: withCache() });

    await waitFor(() => expect(result.current.data).toEqual(questions));
    expect(Object.fromEntries(nth(api.calls, 0).query)).toEqual(query);
  });

  it("reports a failed read", async () => {
    mockApi({ "GET /intel/queue": reply(503, { detail: "Database busy" }) });

    const { result } = renderHook(() => useReviewQueue(), { wrapper: withCache() });

    await waitFor(() => expect(result.current.error).toHaveProperty("message", "Database busy"));
  });
});
