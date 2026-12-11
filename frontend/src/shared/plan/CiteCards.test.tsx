// The cards that the result of a query cites (SPEC 2.21): in its cell, and in the dialog that chooses them.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Card, InvestigationPlan, PlanCard, TechQuestion, TechStep } from "@shared/types";
import recordedCards from "../../test/fixtures/api/investigation-cards.json";
import { investigationPlan, RECORDED, techQuestion, techSource, techStep } from "../../test/investigationPlan";
import { question, UNBROKEN, worked } from "../../test/planList";
import { emitLive, failOnce, latestToast, nth, reply } from "../../test/render";
import { cardChoices } from "./cards";
import { AT, decider } from "./planTestKit";
import { grid, openQuestion, PQ, sentOnce, STEP, stepRow } from "./techTestKit";
import { stepsOf } from "./techState";

const INV = worked({ id: "inv_1", number: 1, title: "Finance workstation beaconing" });
const ZIP = "ext:zip";
const CARDS = "GET /investigations/:id/cards";
const PUT = `PUT ${STEP}/cards`;
const PUT_AT = `PUT ${AT}/steps/pst_zip/cards`;

const recorded = recordedCards as unknown as Card[];
const choices = cardChoices(recorded);
const [newest, second, third] = choices as [(typeof choices)[0], (typeof choices)[0], (typeof choices)[0]];

function cited(...items: { id: string; label: string }[]): PlanCard[] {
  return items.map(({ id, label }) => ({ id, label }));
}

function zip(o: Partial<TechStep> = {}): TechStep {
  return techStep({ id: "pst_zip", what: ZIP, outcome: "found", note: "Three", ...o });
}

function row(step: TechStep, o: Partial<TechQuestion> = {}): TechQuestion {
  return techQuestion({ id: "prw_1", investigation: INV, sources: [techSource({ id: "psc_1", steps: [step] })], ...o });
}

function planOf(rows: TechQuestion[], o: Partial<InvestigationPlan> = {}): InvestigationPlan {
  return investigationPlan(rows, { question: question({ id: PQ, investigations: [INV] }), ...o });
}

/** The page on one query's result, with the investigation's recorded cards to choose from. */
function openOn(step: TechStep, routes: Record<string, unknown> = {}) {
  return openQuestion({ plan: planOf([row(step)]), routes: { [CARDS]: recorded, ...routes } });
}

const cell = () => within(stepRow(ZIP));
const dialog = () => within(screen.getByRole("dialog", { name: "Cite cards" }));
const box = (item: { label: string }) => dialog().findByRole("checkbox", { name: new RegExp(escaped(item.label)) });
const save = () => dialog().getByRole("button", { name: "Save" });

function escaped(words: string): string {
  return words.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

async function openCiting(name: "Cite cards" | "Change the cited cards"): Promise<void> {
  await grid();
  await userEvent.click(cell().getByRole("button", { name }));
}

describe("The cards a result cites, in its cell", () => {
  it("are counted, in a link to the investigation they are on, which names them", async () => {
    openOn(zip({ cards: cited({ id: "a", label: "One" }, { id: "b", label: "Two" }) }));
    await grid();

    const link = cell().getByRole("link", { name: "2 cards on #1" });
    expect(link).toHaveAttribute("href", "/i/inv_1");
    expect(link).toHaveAttribute("title", "One\nTwo");
  });

  it("count one, and name ten of fifty", async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({ id: `crd_${i}`, label: `Card ${i}` }));
    const other = { ...zip({ cards: cited({ id: "a", label: "One" }) }), id: "pst_rar", what: "ext:rar" };
    openQuestion({
      plan: planOf([row(zip({ cards: fifty }), { sources: [techSource({ steps: [zip({ cards: fifty }), other] })] })]),
    });
    await grid();

    expect(within(stepRow("ext:rar")).getByRole("link", { name: "1 card on #1" })).toBeInTheDocument();
    const names = cell().getByRole("link", { name: "50 cards on #1" }).title.split("\n");
    expect([names.length, names[0], names.at(-1)]).toEqual([11, "Card 0", "and 40 more"]);
  });

  it.each([
    { what: "a query that has come back", step: zip(), offers: true },
    { what: "a query nothing came of", step: zip({ outcome: "nothing" }), offers: true },
    { what: "a query that isn't started", step: zip({ outcome: "todo" }), offers: false },
    { what: "a query that is running", step: zip({ outcome: "running" }), offers: false },
  ])("can be chosen for $what: $offers", async ({ step, offers }) => {
    openOn(step);
    await grid();

    expect(cell().queryByRole("button", { name: "Cite cards" }) !== null).toBe(offers);
  });

  it("can't be chosen for a technical question that no investigation works", async () => {
    openQuestion({ plan: planOf([row(zip(), { investigation: null })]) });
    await grid();

    expect(cell().queryByRole("button", { name: "Cite cards" })).not.toBeInTheDocument();
  });

  it("are read by Management, who chooses none", async () => {
    const step = zip({ cards: cited({ id: "a", label: "One" }) });
    openQuestion({ plan: planOf([row(step)], { works: false }), me: decider });
    await grid();

    expect(cell().getByRole("link", { name: "1 card on #1" })).toBeInTheDocument();
    expect(cell().queryByRole("button")).not.toBeInTheDocument();
  });

  it("show in what the server recorded", async () => {
    const cites = RECORDED.hunter.rows.flatMap(stepsOf).find((k) => k.cards.length > 0)!;
    openQuestion();
    await grid();

    const link = within(stepRow(cites.what)).getByRole("link", { name: /^\d+ cards on #1$/ });
    expect(link.title.split("\n")).toEqual(cites.cards.map((card) => card.label));
  });
});

describe("Choosing the cards a result cites", () => {
  it("lists the investigation's, the newest first, with what each is, who posted it and when", async () => {
    openOn(zip());
    await openCiting("Cite cards");

    expect(dialog().getByText(ZIP)).toBeInTheDocument();
    expect(await dialog().findByRole("group", { name: "The cards on #1 that show its result" })).toBeInTheDocument();
    const boxes = dialog().getAllByRole("checkbox");
    expect(boxes).toHaveLength(choices.length);
    expect(boxes[0]!.closest("label")).toHaveTextContent(`${newest.label}${newest.hint}`);
    expect(save()).toBeDisabled();
  });

  it("sends what was changed, and says that it was", async () => {
    const api = openOn(zip({ cards: cited(second, third) }), { [PUT]: row(zip()) });
    await openCiting("Change the cited cards");

    expect(await box(second)).toBeChecked();
    expect(await box(newest)).not.toBeChecked();
    await userEvent.click(await box(newest));
    await userEvent.click(await box(third));
    await userEvent.click(save());

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sentOnce(api, PUT_AT)).toEqual({ add: [newest.id], remove: [third.id] });
    expect(latestToast()).toHaveTextContent("Cited cards saved");
    expect(cell().getByRole("button", { name: "Change the cited cards" })).toHaveFocus();
  });

  it("keeps what was ticked when it is refused, and says why", async () => {
    openOn(zip(), { [PUT]: reply(404, { detail: "The card was not found" }) });
    await openCiting("Cite cards");

    await userEvent.click(await box(newest));
    await userEvent.click(save());

    await waitFor(() => expect(latestToast()).toHaveTextContent("The card was not found"));
    expect(await box(newest)).toBeChecked();
    expect(save()).toBeEnabled();
  });

  it("lets go of a card as it is deleted on the investigation, which would have every save refused", async () => {
    let cards = recorded;
    openOn(zip(), { [CARDS]: () => cards });
    await openCiting("Cite cards");
    await userEvent.click(await box(newest));
    await userEvent.click(await box(second));

    cards = recorded.filter((c) => c.id !== newest.id);
    await waitFor(() => emitLive("inv:inv_1", "card", { card_id: newest.id }));

    await waitFor(() => expect(dialog().getAllByRole("checkbox")).toHaveLength(choices.length - 1));
    expect(await box(second)).toBeChecked();
    expect(dialog().getByText(`1 of ${choices.length - 1} chosen`)).toBeInTheDocument();
  });

  it("shows what somebody else cites meanwhile, and keeps what was ticked here", async () => {
    let step = zip();
    const api = openQuestion({
      plan: () => planOf([row(step)]),
      routes: { [CARDS]: recorded, [PUT]: row(zip()) },
    });
    await openCiting("Cite cards");
    await userEvent.click(await box(newest));

    step = zip({ cards: cited(second) });
    await api.reload();

    await waitFor(async () => expect(await box(second)).toBeChecked());
    await userEvent.click(save());
    await waitFor(() => expect(sentOnce(api, PUT_AT)).toEqual({ add: [newest.id], remove: [] }));
  });

  it.each([
    { what: "its technical question left the investigation", now: [row(zip(), { investigation: null })] },
    { what: "its query was taken out", now: [row(zip({ id: "pst_other" }))] },
    { what: "its technical question was removed", now: [] },
  ])("says so, and saves nothing, when $what meanwhile", async ({ now }) => {
    let rows = [row(zip())];
    const api = openQuestion({ plan: () => planOf(rows), routes: { [CARDS]: recorded } });
    await openCiting("Cite cards");
    await userEvent.click(await box(newest));

    rows = now;
    await api.reload();

    expect(await dialog().findByRole("status")).toHaveTextContent(
      "Somebody took this out of #1 meanwhile, so it can't cite its cards now.",
    );
    expect(await box(newest)).toBeChecked(); // to be seen, and not lost
    expect(save()).toBeDisabled();
  });

  it("says when the cards can't be loaded, and loads them again", async () => {
    openOn(zip(), { [CARDS]: failOnce(recorded) });
    await openCiting("Cite cards");

    expect(await dialog().findByText("Could not load the investigation's cards")).toBeInTheDocument();
    await userEvent.click(dialog().getByRole("button", { name: "Try again" }));
    expect(await box(newest)).toBeInTheDocument();
  });

  it("says when the investigation has none to cite", async () => {
    const lines = recorded.filter((c) => c.kind === "system" || c.kind === "coach");
    expect(lines.length).toBeGreaterThan(0);
    openOn(zip(), { [CARDS]: lines });
    await openCiting("Cite cards");

    expect(await dialog().findByText("#1 has no cards to cite yet.")).toBeInTheDocument();
  });

  it("finds one of three hundred by its words, or by who posted it", async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({
      ...nth(recorded, 0),
      id: `crd_${i}`,
      kind: "note" as const,
      evidence: null,
      body: i === 7 ? `The archive ${UNBROKEN}` : `Note ${i}`,
      author_name: i === 9 ? "Quinn Avery" : "Lee Park",
    }));
    openOn(zip(), { [CARDS]: many });
    await openCiting("Cite cards");
    const find = await dialog().findByRole("searchbox", { name: "Find a card" });

    await userEvent.type(find, "the archive");
    expect(dialog().getAllByRole("checkbox")).toHaveLength(1);
    await userEvent.clear(find);
    await userEvent.type(find, "quinn");

    expect(dialog().getAllByRole("checkbox")).toHaveLength(1);
    expect(dialog().getByText("Note 9")).toBeInTheDocument();
  });

  it("closes on Escape, and sends nothing", async () => {
    const api = openOn(zip());
    await openCiting("Cite cards");
    await userEvent.click(await box(newest));

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.called(PUT_AT)).toEqual([]);
    expect(cell().getByRole("button", { name: "Cite cards" })).toHaveFocus();
  });
});
