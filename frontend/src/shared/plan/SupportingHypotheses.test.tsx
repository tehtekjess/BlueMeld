import { describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanList, PlanRequirements as Requirements } from "@shared/types";
import { latestToast, mockApi, nth, renderPage, reply } from "../../test/render";
import { held } from "../../test/held";
import recordedRequirements from "../../test/fixtures/api/workspace-plan-requirements.json";
import {
  deciderPlanList,
  emptyPlanList,
  heaviestPlanList,
  hypothesis,
  planList,
  requirementIds,
} from "../../test/planList";
import { PlanRequirements } from "./PlanRequirements";
import { AT, hunter, PLAN, source } from "./planTestKit";

const requirements = recordedRequirements as unknown as Requirements;
const second = nth(requirements.requirements, 1);
const SUPPORT = `PUT ${PLAN}/requirements/:req/hypotheses`;

const tasks = hypothesis({ text: "It keeps a task", tactic: "persistence", requirement_ids: requirementIds(2) });
const control = hypothesis({
  text: "It is still in control",
  tactic: "command-and-control",
  verdict: "supported",
  requirement_ids: requirementIds(1, 2),
});
const phish = hypothesis({
  text: "It phished its way in",
  tactic: "initial-access",
  requirement_ids: requirementIds(3),
});
const idea = hypothesis({ text: "Only an idea", state: "suggested", requirement_ids: requirementIds(2) });
const hypotheses = [tasks, control, phish, idea];

/** Requirement 2's details, opened from its line on the plan. */
async function openSecond(list: unknown, routes: Record<string, unknown> = {}) {
  const api = mockApi({ [`GET ${PLAN}/requirements`]: requirements, [`GET ${PLAN}/list`]: list, ...routes });
  const { client } = renderPage(<PlanRequirements source={source} />, { me: hunter });
  await userEvent.click(await screen.findByRole("button", { name: new RegExp(second.text.replace("?", "\\?")) }));
  return { ...api, reload: () => act(() => client.invalidateQueries()) };
}

const details = () => within(screen.getByRole("dialog", { name: "Requirement 2" }));
const chooser = () => within(screen.getByRole("dialog", { name: "Hypotheses that support requirement 2" }));
const supporting = async () =>
  within(await details().findByRole("list", { name: "Hypotheses that support it" }))
    .getAllByRole("listitem")
    .map((i) => i.textContent);

describe("The hypotheses that support a requirement", () => {
  it("lists those on the plan in the matrix's order, each with its tactic and verdict", async () => {
    await openSecond(planList({ hypotheses }));

    expect(await supporting()).toEqual([
      "It keeps a taskPersistenceTesting",
      "It is still in controlCommand and controlSupported",
    ]);
    // a hunter reads them
    expect(details().queryByRole("button", { name: /support/ })).not.toBeInTheDocument();
  });

  it("shows the first five of many, and all of them on request, the answers under them", async () => {
    const list = heaviestPlanList();
    const all = list.hypotheses.filter((h) => h.requirement_ids.includes(second.id));
    await openSecond(list);

    expect(await supporting()).toHaveLength(5);
    expect(details().getByText(second.team_answer!.text)).toBeInTheDocument();
    await userEvent.click(details().getByRole("button", { name: `Show all ${all.length}` }));
    expect(await supporting()).toHaveLength(all.length);
    await userEvent.click(details().getByRole("button", { name: "Show the first five" }));
    expect(await supporting()).toHaveLength(5);
  });

  it.each([
    {
      case: "none supports it",
      list: deciderPlanList({ hypotheses: [phish] }),
      says: "No hypothesis supports it yet.",
    },
    { case: "the plan has none", list: emptyPlanList({ decides: true }), says: "The plan has no hypotheses yet." },
    {
      case: "the only ones are suggested",
      list: deciderPlanList({ hypotheses: [idea] }),
      says: "The plan has no hypotheses yet.",
    },
  ])("says so when $case", async ({ list, says }) => {
    await openSecond(list);

    expect(await details().findByText(says)).toBeInTheDocument();
    // there is nothing to choose from on a plan with none
    const any = list.hypotheses.some((h) => h.state === "current");
    expect(details().queryAllByRole("button", { name: "Change which support it" })).toHaveLength(any ? 1 : 0);
  });

  it("says why they didn't load, and tries again, the rest of the details shown meanwhile", async () => {
    let down = true;
    await openSecond(() => (down ? reply(500, { detail: "The server stopped." }) : planList({ hypotheses })));

    expect(await details().findByText("Could not load the hypotheses")).toBeInTheDocument();
    expect(details().getByText(second.why)).toBeInTheDocument();
    down = false;
    await userEvent.click(details().getByRole("button", { name: "Try again" }));
    expect(await supporting()).toHaveLength(2);
  });

  it("shows that they are loading", async () => {
    const slow = held(planList({ hypotheses }));
    await openSecond(slow.handler);

    expect(details().getByText("Loading…")).toBeInTheDocument();
    slow.release(0);
    expect(await supporting()).toHaveLength(2);
  });
});

describe("Choosing the hypotheses that support a requirement", () => {
  const choose = () => userEvent.click(details().getByRole("button", { name: "Change which support it" }));
  const tick = (text: string) => chooser().getByRole("checkbox", { name: text });

  it("offers all those on the plan, and saves which do, for someone who decides", async () => {
    let list: PlanList = deciderPlanList({ hypotheses });
    const api = await openSecond(() => list, {
      [SUPPORT]: () => {
        const now = (h: typeof tasks) => ({ ...h, requirement_ids: requirementIds(2) });
        list = deciderPlanList({ hypotheses: [{ ...tasks, requirement_ids: [] }, now(control), now(phish), idea] });
        return { ok: true };
      },
    });
    await supporting();

    await choose();
    expect(chooser().getByText(second.text)).toBeInTheDocument();
    expect(
      chooser()
        .getAllByRole("checkbox")
        .map((c) => (c as HTMLInputElement).checked),
    ).toEqual([true, true, false]); // those that do come first
    expect(chooser().queryByRole("checkbox", { name: idea.text })).not.toBeInTheDocument();
    expect(chooser().getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(tick(tasks.text));
    await userEvent.click(tick(phish.text));
    await userEvent.click(chooser().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Supporting hypotheses saved"));
    const [call, ...more] = api.calls.filter((c) => c.method === "PUT");
    expect(more).toEqual([]);
    expect(call!.path).toBe(`${AT}/requirements/${second.id}/hypotheses`);
    expect(call!.body).toEqual({ hypothesis_ids: [phish.id, control.id] });
    // back to the details, as they are now
    expect(await supporting()).toEqual([
      "It phished its way inInitial accessTesting",
      "It is still in controlCommand and controlSupported",
    ]);
  });

  it("goes back to the details, with nothing saved, when it is cancelled", async () => {
    const api = await openSecond(deciderPlanList({ hypotheses }));
    await supporting();
    await choose();
    await userEvent.click(tick(phish.text));

    await userEvent.keyboard("{Escape}");

    expect(await supporting()).toHaveLength(2);
    expect(api.calls.filter((c) => c.method === "PUT")).toEqual([]);
  });

  it("keeps what was ticked when it is refused, and says why", async () => {
    await openSecond(deciderPlanList({ hypotheses }), {
      [SUPPORT]: reply(404, { detail: "The hypothesis was not found" }),
    });
    await supporting();
    await choose();
    await userEvent.click(tick(phish.text));
    await userEvent.click(chooser().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The hypothesis was not found"));
    expect(tick(phish.text)).toBeChecked();
    expect(chooser().getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("leaves out a hypothesis taken off the plan while it was open, which it no longer lists", async () => {
    let list = deciderPlanList({ hypotheses });
    const api = await openSecond(() => list, { [SUPPORT]: { ok: true } });
    await supporting();
    await choose();
    await userEvent.click(tick(phish.text));

    list = deciderPlanList({ hypotheses: [control, phish] });
    await api.reload();
    await waitFor(() => expect(chooser().getAllByRole("checkbox")).toHaveLength(2));
    await userEvent.click(chooser().getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ hypothesis_ids: [phish.id, control.id] }),
    );
  });
});
