// The tactics a team expects to find nothing under (SPEC 2.21): what the strip and the list say of them, and marking
// one.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanList } from "@shared/types";
import { latestToast, nth, reply } from "../../test/render";
import { held } from "../../test/held";
import { deciderPlanList, hypothesis, MARA, notExpected, planList, planTactics, UNBROKEN } from "../../test/planList";
import { tacticGroups } from "./hypotheses";
import { AT, cell, decider, group, listed, loaded, openLists, PLAN } from "./planTestKit";

const MARK = `${PLAN}/tactics/:tactic/not-expected`;
const impact = `${AT}/tactics/impact/not-expected`;
const keeps = hypothesis({ text: "It stays in", tactic: "persistence" });
const why = "Nothing was encrypted, and the backups ran.";
/** A plan with one hypothesis, which expects no Impact. */
const off = { hypotheses: [keeps], tactics: planTactics({}, { impact: notExpected(why) }) };
const decided = (o: Partial<PlanList> = {}) => deciderPlanList({ hypotheses: [keeps], tactics: planTactics(), ...o });

async function openAt(tactic: string, o: Parameters<typeof openLists>[0]) {
  const api = openLists({ ...o, at: `?tactic=${tactic}` });
  await loaded();
  return api;
}

const box = () => screen.getByRole("textbox", { name: "Why the team expects nothing here" });
const dialog = () => within(screen.getByRole("dialog"));
const inGroup = (name: string, button: string) => within(group(name)).getByRole("button", { name: button });

describe("A tactic that is not expected", () => {
  it("says so in the strip, which counts it, with why in its tooltip", async () => {
    openLists({ list: planList(off) });
    await loaded();

    expect(cell("Impact")).toHaveAccessibleName("Impact: Not expected");
    expect(cell("Impact")).toHaveAttribute("title", `What the actor breaks. Not expected: ${why}`);
    expect(cell("Impact")).toHaveClass("is-off");
    expect(cell("Impact")).not.toHaveClass("is-blank");
    expect(screen.getByText("1 of 14 have a hypothesis · 1 not expected")).toBeInTheDocument();
    expect(cell("Discovery")).toHaveAccessibleName("Discovery: No hypothesis yet");
  });

  it("says why and who said so, to everyone, once it is chosen", async () => {
    await openAt("impact", { list: planList({ ...off, orders: false }) });

    const here = within(group("Impact"));
    expect(here.getByText(why, { exact: false })).toHaveTextContent(`Not expected: ${why} ${MARA.name}, 4h ago`);
    expect(here.queryByRole("button", { name: /Change the reason|Mark as/ })).not.toBeInTheDocument();
    expect(here.queryByText(/No hypothesis yet/)).not.toBeInTheDocument();
  });

  it("is still marked when TTP reports are filed under it", async () => {
    openLists({ list: planList({ ...off, tactics: planTactics({ impact: 2 }, { impact: notExpected(why) }) }) });
    await loaded();

    expect(cell("Impact")).toHaveAccessibleName("Impact: Not expected, 2 TTP reports");
    expect(cell("Impact")).toHaveClass("is-off", "is-unexpected");
  });

  it("says why over a hypothesis that is only suggested under it", async () => {
    const idea = hypothesis({ text: "It wipes disks", tactic: "impact", state: "suggested" });
    openLists({ list: planList({ ...off, hypotheses: [keeps, idea] }) });
    await loaded();

    expect(within(group("Impact")).getByText(/^Not expected:/)).toBeInTheDocument();
    expect(listed(group("Impact"))).toEqual(["It wipes disks"]);
  });

  it("has a hypothesis like any other, once there is one on the plan", () => {
    const list = planList({ ...off, hypotheses: [hypothesis({ tactic: "impact" })], tactics: planTactics() });

    expect(tacticGroups(list).find((g) => g.id === "impact")).toMatchObject({ current: 1, notExpected: null });
    expect(tacticGroups(planList(off)).find((g) => g.id === "impact")!.notExpected!.reason).toBe(why);
  });

  it("shows the longest reason there is", async () => {
    const long = `${UNBROKEN} `.repeat(3).trim();
    await openAt("impact", { list: planList({ ...off, tactics: planTactics({}, { impact: notExpected(long) }) }) });

    expect(within(group("Impact")).getByText(long, { exact: false })).toBeInTheDocument();
  });
});

describe("Marking a tactic as not expected", () => {
  it("is for someone who decides, with a reason, which everyone then sees", async () => {
    let list = decided();
    const mark = () => {
      list = deciderPlanList(off);
      return { ok: true };
    };
    const api = await openAt("impact", { list: () => list, me: decider, routes: { [`PUT ${MARK}`]: mark } });

    await userEvent.click(inGroup("Impact", "Mark as not expected"));
    expect(screen.getByRole("dialog", { name: "Mark Impact as not expected" })).toBeInTheDocument();
    expect(box()).toHaveFocus();
    const send = dialog().getByRole("button", { name: "Mark as not expected" });
    expect(send).toBeDisabled();
    await userEvent.type(box(), "   ");
    expect(send).toBeDisabled();
    await userEvent.type(box(), why);
    await userEvent.click(send);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(nth(api.called(`PUT ${impact}`), 0).body).toEqual({ reason: why });
    expect(latestToast()).toHaveTextContent("Impact marked as not expected");
    const said = await within(group("Impact")).findByText(/^Not expected:/);
    await waitFor(() => expect(said.closest("p")).toHaveFocus()); // the button pressed is gone
  });

  it("keeps what was written when it is refused, and says why", async () => {
    const refused = reply(409, { detail: "Move or remove the hypotheses under this tactic first" });
    await openAt("impact", { list: decided(), routes: { [`PUT ${MARK}`]: refused } });

    await userEvent.click(inGroup("Impact", "Mark as not expected"));
    await userEvent.type(box(), why);
    await userEvent.click(dialog().getByRole("button", { name: "Mark as not expected" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Move or remove the hypotheses under this tactic"));
    expect(box()).toHaveValue(why);
  });

  it("is sent once, however often it is pressed", async () => {
    const slow = held({ ok: true });
    await openAt("impact", { list: decided(), routes: { [`PUT ${MARK}`]: slow.handler } });
    await userEvent.click(inGroup("Impact", "Mark as not expected"));
    await userEvent.type(box(), why);

    await userEvent.dblClick(dialog().getByRole("button", { name: "Mark as not expected" }));

    expect(slow.calls).toHaveLength(1);
    slow.release(0);
  });

  it.each([
    {
      who: "someone who doesn't decide",
      tactic: "impact",
      name: "Impact",
      list: planList({ ...off, tactics: planTactics() }),
    },
    { who: "a tactic that has a hypothesis", tactic: "persistence", name: "Persistence", list: decided() },
  ])("isn't offered to $who", async ({ tactic, name, list }) => {
    await openAt(tactic, { list });

    expect(group(name)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as not expected" })).not.toBeInTheDocument();
  });

  it("is offered with only a suggestion under it, for the tactic that is chosen", async () => {
    const idea = hypothesis({ text: "It wipes disks", tactic: "impact", state: "suggested" });
    openLists({ list: decided({ hypotheses: [keeps, idea] }) });
    await loaded();
    expect(screen.queryByRole("button", { name: "Mark as not expected" })).not.toBeInTheDocument();

    await userEvent.click(cell("Impact"));

    expect(inGroup("Impact", "Mark as not expected")).toBeInTheDocument();
    expect(within(group("Impact")).getByText("No hypothesis on the plan yet, only suggested.")).toBeInTheDocument();
  });

  it("changes the reason, starting from the one it has", async () => {
    const api = await openAt("impact", { list: deciderPlanList(off), routes: { [`PUT ${MARK}`]: { ok: true } } });

    await userEvent.click(inGroup("Impact", "Change the reason"));
    expect(screen.getByRole("dialog", { name: "Why Impact is not expected" })).toBeInTheDocument();
    expect(box()).toHaveValue(why);
    expect(dialog().getByRole("button", { name: "Save the reason" })).toBeDisabled(); // nothing changed yet
    await userEvent.type(box(), " We looked.");
    await userEvent.click(dialog().getByRole("button", { name: "Save the reason" }));

    await waitFor(() => expect(latestToast()).toHaveTextContent("Reason saved"));
    expect(nth(api.called(`PUT ${impact}`), 0).body).toEqual({ reason: `${why} We looked.` });
  });

  it("is taken back, by keyboard, the focus staying with the tactic", async () => {
    let list = deciderPlanList(off);
    const unmark = () => {
      list = decided();
      return { ok: true };
    };
    const api = await openAt("impact", { list: () => list, me: decider, routes: { [`DELETE ${MARK}`]: unmark } });

    inGroup("Impact", "Mark as expected").focus();
    await userEvent.keyboard("{Enter}");

    const none = await within(group("Impact")).findByText(/^No hypothesis yet/);
    expect(api.called(`DELETE ${impact}`)).toHaveLength(1);
    expect(latestToast()).toHaveTextContent("Impact is expected again");
    await waitFor(() => expect(none).toHaveFocus());
  });

  it("says why it couldn't be taken back", async () => {
    const refused = reply(409, { detail: "The tactic is not marked as not expected" });
    await openAt("impact", { list: deciderPlanList(off), routes: { [`DELETE ${MARK}`]: refused } });

    await userEvent.click(inGroup("Impact", "Mark as expected"));

    await waitFor(() => expect(latestToast()).toHaveTextContent("The tactic is not marked as not expected"));
    expect(inGroup("Impact", "Mark as expected")).toBeEnabled();
  });
});
