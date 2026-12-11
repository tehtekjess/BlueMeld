import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { latestToast, reply } from "../../test/render";
import { held } from "../../test/held";
import { deciderPlanList, emptyPlanList, planList } from "../../test/planList";
import { AT, decider, loaded, openLists, PLAN } from "./planTestKit";

const QUESTIONS = `GET ${PLAN}/export/questions.csv`;
const QUERIES = `GET ${PLAN}/export/queries.csv`;

/** The plan's Download menu, in the list's toolbar. */
function downloadButton(): HTMLElement {
  return screen.getByRole("button", { name: "Download the plan" });
}

/** Open the menu: the files it offers, by name. */
async function openMenu(): Promise<string[]> {
  await userEvent.click(downloadButton());
  const box = downloadButton().parentElement!;
  return within(box)
    .getAllByRole("button")
    .slice(1)
    .map((b) => b.textContent);
}

async function pick(label: string): Promise<void> {
  await openMenu();
  await userEvent.click(screen.getByRole("button", { name: label }));
}

/** Leave nothing focused, as a browser does when the focused button is disabled. (jsdom keeps the focus on a disabled
 * button, and won't blur one, so the focus goes to something that then leaves the page.) */
function loseFocus(): void {
  const gone = document.createElement("button");
  document.body.append(gone);
  gone.focus();
  gone.remove();
}

/** The browser saving a file, faked: each click on a link that downloads one. */
function saving() {
  return vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
}

afterEach(() => vi.restoreAllMocks());

describe("The plan's Download menu", () => {
  it("sits in the list's toolbar beside folding every tactic, and offers the two files", async () => {
    openLists();
    await loaded();

    const tools = downloadButton().closest(".plan-list-tools");
    expect(tools).not.toBeNull();
    expect(within(tools as HTMLElement).getByRole("button", { name: "Fold every tactic" })).toBeInTheDocument();
    expect(downloadButton()).toHaveTextContent("Download");
    expect(await openMenu()).toEqual(["Questions (CSV)", "Queries and actions (CSV)"]);
  });

  it.each([
    ["Questions (CSV)", QUESTIONS, `${AT}/export/questions.csv`],
    ["Queries and actions (CSV)", QUERIES, `${AT}/export/queries.csv`],
  ])("downloads %s as a file the browser saves", async (label, route, path) => {
    const saved = saving();
    const api = openLists({ routes: { [route]: "priority,place" } });
    await loaded();

    await pick(label);

    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(api.calls.filter((c) => c.path.includes("/export/")).map((c) => c.path)).toEqual([path]);
    expect(screen.queryByRole("button", { name: label })).not.toBeInTheDocument(); // the menu closed
    expect(downloadButton()).toHaveFocus();
  });

  it("shows that it is working until the file arrives, and downloads one file at a time", async () => {
    const saved = saving();
    const file = held("question");
    openLists({ routes: { [QUESTIONS]: file.handler } });
    await loaded();

    await pick("Questions (CSV)");

    expect(downloadButton()).toBeDisabled();
    expect(file.waiting()).toBe(1);
    file.release(0);
    await waitFor(() => expect(downloadButton()).toBeEnabled());
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("gives the focus back to its button once the file arrives, which a browser takes away while it is disabled", async () => {
    saving();
    const file = held("question");
    openLists({ routes: { [QUESTIONS]: file.handler } });
    await loaded();
    await pick("Questions (CSV)");
    loseFocus(); // as a browser does while the button is disabled
    expect(downloadButton()).not.toHaveFocus();

    file.release(0);

    await waitFor(() => expect(downloadButton()).toHaveFocus());
  });

  it("leaves the focus where the person put it while the file was coming", async () => {
    saving();
    const file = held("question");
    openLists({ routes: { [QUESTIONS]: file.handler } });
    await loaded();
    await pick("Questions (CSV)");
    const elsewhere = screen.getByRole("tab", { name: "By priority" });
    elsewhere.focus();

    file.release(0);

    await waitFor(() => expect(downloadButton()).toBeEnabled());
    expect(elsewhere).toHaveFocus();
  });

  it("says why when the file can't be downloaded, and can be asked again", async () => {
    const saved = saving();
    const api = openLists({ routes: { [QUERIES]: reply(404, { detail: "The workspace was not found" }) } });
    await loaded();

    await pick("Queries and actions (CSV)");

    await waitFor(() => expect(latestToast()).toHaveTextContent("The workspace was not found"));
    expect(saved).not.toHaveBeenCalled();
    expect(downloadButton()).toBeEnabled();
    await pick("Queries and actions (CSV)");
    await waitFor(() => expect(api.called(`GET ${AT}/export/queries.csv`)).toHaveLength(2));
  });

  it("is there for an empty plan, whose files hold their header row alone", async () => {
    openLists({ list: emptyPlanList() });
    await loaded();
    expect(downloadButton()).toBeInTheDocument();
  });

  it("is the same for Management, who reads every team's plan", async () => {
    openLists({ list: deciderPlanList(planList()), me: decider });
    await loaded();
    expect(await openMenu()).toEqual(["Questions (CSV)", "Queries and actions (CSV)"]);
  });
});
