import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage } from "../test/render";
import { AssistancePage } from "./AssistancePage";
import { broken, gold, pending, question } from "./goldTestKit";
import type { AssistanceRequest, Me } from "@shared/types";

// The demo has one open question; the answered and resolved ones are built from it.
const answered: AssistanceRequest = {
  ...question,
  id: `${question.id}_answered`,
  status: "answered",
  platform: "Palo Alto",
  question: "Which rule on the Palo Alto blocks 203.0.113.44?",
};
const resolved: AssistanceRequest = {
  ...question,
  id: `${question.id}_resolved`,
  status: "resolved",
  platform: "",
  question: "Where do I export the proxy log from?",
  resolved_at: question.created_at,
  resolved_by_name: gold.user.name,
};
const all = [question, answered, resolved];

function renderQueue(assistance: unknown, url = "/", me: Me = gold) {
  const api = mockApi({ "GET /gold/assistance": assistance });
  renderPage(<AssistancePage />, { me, path: "/", url });
  return api;
}

/** Matches an accessible name that contains `text`. */
const naming = (text: string) => (name: string) => name.includes(text);
const threadLinks = (questions: AssistanceRequest[]) => questions.map((q) => `/assistance/${q.id}`);

describe("Gold assistance queue", () => {
  it("shows the loading state while the questions load", () => {
    renderQueue(pending);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("loads again with Try again after a failed load", async () => {
    renderQueue(broken);
    await screen.findByTestId("load-error");
    const api = mockApi({ "GET /gold/assistance": [question] });

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(question.question)).toBeInTheDocument();
    expect(api.called("GET /gold/assistance")[0]?.query.get("status")).toBe("all");
  });

  it("says there are no open questions when the queue is empty", async () => {
    renderQueue([]);

    expect(await screen.findByText("No open questions")).toBeInTheDocument();
  });

  it("says 'Nothing here' on an empty tab other than Open", async () => {
    renderQueue([question], "/?tab=resolved");

    expect(await screen.findByText("Nothing here")).toBeInTheDocument();
  });

  it("lists an open question with its platform, status, team and investigation, linking to its thread", async () => {
    renderQueue(all);

    const link = await screen.findByRole("link", { name: naming(question.question) });

    expect(link).toHaveAttribute("href", `/assistance/${question.id}`);
    expect(within(link).getByText(question.platform)).toBeInTheDocument();
    expect(within(link).getByText("Open")).toBeInTheDocument();
    expect(link).toHaveTextContent(
      `${question.workspace_name} · #${question.investigation!.number} ${question.investigation!.title}`,
    );
    expect(link).toHaveTextContent(`${question.requested_by_name} · asked`);
  });

  it("counts the questions in each status on its tab", async () => {
    renderQueue(all);

    await screen.findByText(question.question);

    expect(screen.getByRole("tab", { name: /Open/ })).toHaveTextContent("Open1");
    expect(screen.getByRole("tab", { name: /Answered/ })).toHaveTextContent("Answered1");
    expect(screen.getByRole("tab", { name: /Resolved/ })).toHaveTextContent("Resolved1");
    expect(screen.getByRole("tab", { name: "All" })).toHaveTextContent(/^All$/);
  });

  it.each([
    ["Answered", [answered]],
    ["Resolved", [resolved]],
    ["All", all],
  ])("shows only the %s questions on that tab", async (tab, expected) => {
    renderQueue(all);
    await screen.findByText(question.question);

    await userEvent.click(screen.getByRole("tab", { name: new RegExp(`^${tab}`) }));

    expect(screen.getByRole("tab", { name: new RegExp(`^${tab}`) })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(threadLinks(expected));
  });

  it("says who resolved a resolved question", async () => {
    renderQueue(all, "/?tab=resolved");

    const link = await screen.findByRole("link", { name: naming(resolved.question) });

    expect(link).toHaveTextContent(`resolved by ${resolved.resolved_by_name}`);
    expect(within(link).getByText("Resolved")).toBeInTheDocument();
  });

  it("opens on the tab the address names", async () => {
    renderQueue(all, "/?tab=answered");

    expect(await screen.findByText(answered.question)).toBeInTheDocument();
    expect(screen.queryByText(question.question)).not.toBeInTheDocument();
  });

  it("falls back to the open questions when the address names no known tab", async () => {
    renderQueue(all, "/?tab=archived");

    expect(await screen.findByText(question.question)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Open/ })).toHaveAttribute("aria-selected", "true");
  });

  it("returns to the open questions from another tab", async () => {
    renderQueue(all, "/?tab=answered");
    await screen.findByText(answered.question);

    await userEvent.click(screen.getByRole("tab", { name: /Open/ }));

    expect(await screen.findByText(question.question)).toBeInTheDocument();
  });

  it("offers each platform the questions name, sorted, once", async () => {
    renderQueue([...all, { ...answered, id: `${answered.id}_2` }]);

    const filter = await screen.findByRole("combobox", { name: "Filter by platform" });

    expect([...(filter as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      "All platforms",
      question.platform,
      answered.platform,
    ]);
  });

  it("filters the list and the counts by platform", async () => {
    const user = userEvent.setup({ delay: null });
    renderQueue(all);
    await screen.findByText(question.question);

    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by platform" }), answered.platform);

    expect(screen.getByText("No open questions")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Open/ })).toHaveTextContent("Open0");
    expect(screen.getByRole("tab", { name: /Answered/ })).toHaveTextContent("Answered1");
    expect(screen.getByRole("tab", { name: /Resolved/ })).toHaveTextContent("Resolved0");
  });

  it("shows every platform again with 'All platforms'", async () => {
    const user = userEvent.setup({ delay: null });
    renderQueue(all, `/?platform=${encodeURIComponent(answered.platform)}`);
    await screen.findByText("No open questions");

    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by platform" }), "All platforms");

    expect(await screen.findByText(question.question)).toBeInTheDocument();
  });

  it("has no platform filter when no question names a platform", async () => {
    renderQueue([resolved], "/?tab=all");

    await screen.findByText(resolved.question);

    expect(screen.queryByRole("combobox", { name: "Filter by platform" })).not.toBeInTheDocument();
  });

  it("names the Gold team as the organization does", async () => {
    renderQueue([]);

    expect(await screen.findByText(new RegExp(`with "Ask ${gold.org.labels.gold}"`))).toBeInTheDocument();
  });

  it("shows a status it does not know as the server sent it", async () => {
    renderQueue([{ ...question, status: "withdrawn" }], "/?tab=all");

    const link = await screen.findByRole("link", { name: naming(question.question) });

    expect(within(link).getByText("withdrawn")).toBeInTheDocument();
  });
});

describe("Gold assistance: the platform filter", () => {
  it("regression: a platform no question names any more stays shown, and can be cleared", async () => {
    const user = userEvent.setup({ delay: null });
    renderQueue(all, "/?platform=Splunk");

    const filter = await screen.findByRole("combobox", { name: "Filter by platform" });
    expect(filter).toHaveValue("Splunk");
    await user.selectOptions(filter, "All platforms");

    expect(await screen.findByText(question.question)).toBeInTheDocument();
  });
});
