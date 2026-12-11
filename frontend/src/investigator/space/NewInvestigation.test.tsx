import type { ReactElement } from "react";
import { useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Investigation, Me } from "@shared/types";
import { held } from "../../test/held";
import { mockApi, nth, renderPage, reply } from "../../test/render";
import board from "../../test/fixtures/api/investigation.json";
import investigations from "../../test/fixtures/api/workspace-investigations.json";
import meInvestigator from "../../test/fixtures/api/me-investigator.json";
import { answered, hypothesis, planList, question, UNBROKEN } from "../../test/planList";
import type { DeconflictMatch } from "./newinvestigation/useDeconflict";
import type { NewInvestigationPreset } from "./newinvestigation/useCreateInvestigation";
import { NewInvestigation } from "./NewInvestigation";

/** What these tests read from the create request. */
interface CreateBody {
  title?: string;
  origin?: string;
  hypothesis?: string;
  plan_question_id?: string;
  plan_row_id?: string;
}

const me = meInvestigator as unknown as Me;
const wsId = nth(me.workspaces, 0).id;
const rows = investigations as unknown as Investigation[];
const b1 = rows.find((r) => r.number === 1)!;
const b3 = rows.find((r) => r.number === 3)!;
const createPath = `POST /workspaces/${wsId}/investigations`;
const deconflictPath = `POST /workspaces/${wsId}/investigations/deconflict`;

/** Two boards that look like the new one: one by its observables and text, one by its text. */
const matches: DeconflictMatch[] = [
  {
    investigation: b1,
    shared_observables: ["203.0.113.44", "cdn-update-service.net", "WKS-FIN-07", "198.51.100.7", "Invoice_4471.docm"],
    similarity: 0.62,
    reason: "observables+text",
  },
  { investigation: b3, shared_observables: [], similarity: 0.4, reason: "text" },
];

function setup() {
  let finish: (v: unknown) => void = () => undefined;
  const api = mockApi({
    "POST /workspaces/:ws/investigations/deconflict": [],
    "POST /workspaces/:ws/investigations": () => new Promise((r) => (finish = r)),
  });
  renderPage(<NewInvestigation wsId="ws_1" onClose={vi.fn()} />);
  return { api, finish: () => finish(board) };
}

/** Where the app is now, shown so a test can read it. */
function Where(): ReactElement {
  const l = useLocation();
  return <output aria-label="Location">{l.pathname + l.search}</output>;
}

/** The dialog as Lee opens it, with the URL shown beside it. */
function openDialog(routes: Record<string, unknown> = {}, preset?: NewInvestigationPreset, who: Me = me) {
  const onClose = vi.fn();
  const api = mockApi({
    "POST /workspaces/:ws/investigations/deconflict": matches,
    "POST /workspaces/:ws/investigations": board,
    "GET /workspaces/:ws/plan/list": planList(),
    ...routes,
  });
  renderPage(
    <>
      <NewInvestigation wsId={wsId} onClose={onClose} preset={preset} />
      <Where />
    </>,
    { me: who, path: "*", url: "/" },
  );
  return { api, onClose };
}

const titleBox = () => screen.getByRole("textbox", { name: "Title" });
const typeTitle = (value: string) => fireEvent.change(titleBox(), { target: { value } });
const typeNote = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText(/WKS-FIN-07 → 203.0.113.44/), { target: { value } });
const location = () => screen.getByRole("status", { name: "Location" });

describe("new investigation", () => {
  it("creates one board on a quick double Enter (regression: it created two)", async () => {
    const { api, finish } = setup();
    const title = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Beacon from WKS-OPS-11" } });
    fireEvent.keyDown(title, { key: "Enter" });
    fireEvent.keyDown(title, { key: "Enter" });
    finish();
    await waitFor(() => expect(screen.getByTestId("navigated-away")).toBeInTheDocument());
    expect(api.called("POST /workspaces/ws_1/investigations")).toHaveLength(1);
  });

  it("drops a hypothesis typed before switching back to an observation", async () => {
    const { api, finish } = setup();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Kerberoasting hunt" } });
    fireEvent.click(screen.getByRole("tab", { name: "From a hypothesis" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Hypothesis" }), {
      target: { value: "Someone requests many service tickets" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "From an observation" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    finish();
    await waitFor(() => expect(api.called("POST /workspaces/ws_1/investigations")).toHaveLength(1));
    const body = nth(api.called("POST /workspaces/ws_1/investigations"), 0).body as CreateBody;
    expect(body.origin).toBe("observation");
    expect(body.hypothesis).toBeUndefined();
  });

  it("sends the hypothesis from a hypothesis", async () => {
    const { api, finish } = setup();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Kerberoasting hunt" } });
    fireEvent.click(screen.getByRole("tab", { name: "From a hypothesis" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Hypothesis" }), {
      target: { value: "Someone requests many service tickets" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    finish();
    await waitFor(() => expect(api.called("POST /workspaces/ws_1/investigations")).toHaveLength(1));
    const body = nth(api.called("POST /workspaces/ws_1/investigations"), 0).body as CreateBody;
    expect(body.hypothesis).toBe("Someone requests many service tickets");
  });
});

describe("new investigation: creating", () => {
  it.each([
    ["no title", ""],
    ["a title of spaces", "   "],
  ])("can't be created with %s", (_case, value) => {
    openDialog();

    typeTitle(value);

    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  });

  it("creates the board from the title and pasted text, and opens it", async () => {
    const { api, onClose } = openDialog({ "POST /workspaces/:ws/investigations/deconflict": [] });

    typeTitle("  Beacon from WKS-OPS-11 ");
    typeNote("2026-10-05T14:31:07Z WKS-OPS-11 → 198.51.100.7:443");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.called(createPath)[0]?.body).toEqual({
      title: "Beacon from WKS-OPS-11",
      origin: "observation",
      first_note: "2026-10-05T14:31:07Z WKS-OPS-11 → 198.51.100.7:443",
      link_relation: "related",
    });
    await waitFor(() => expect(location()).toHaveTextContent(`/w/${wsId}/i/${board.investigation.id}`));
  });

  it("takes the title as the hypothesis when none is written", async () => {
    const { api } = openDialog({ "POST /workspaces/:ws/investigations/deconflict": [] });

    typeTitle("Kerberoasting from workstations");
    fireEvent.click(screen.getByRole("tab", { name: "From a hypothesis" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
    expect(api.called(createPath)[0]?.body).toMatchObject({
      origin: "hypothesis",
      hypothesis: "Kerberoasting from workstations",
    });
  });

  it("starts from a bulletin: prefilled, and linked to it", async () => {
    const { api } = openDialog(
      { "POST /workspaces/:ws/investigations/deconflict": [] },
      {
        title: "Check for the invoice lure",
        first_note: "Subject: Invoice 4471 overdue",
        bulletin_id: "bul_01",
      },
    );

    expect(titleBox()).toHaveValue("Check for the invoice lure");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
    expect(api.called(createPath)[0]?.body).toMatchObject({
      first_note: "Subject: Invoice 4471 overdue",
      bulletin_id: "bul_01",
      origin_detail: "bulletin",
    });
  });

  it("keeps the dialog open and says why when creating fails", async () => {
    const { onClose } = openDialog({
      "POST /workspaces/:ws/investigations/deconflict": [],
      "POST /workspaces/:ws/investigations": reply(403, { detail: "Only team members may open boards" }),
    });

    typeTitle("Beacon from WKS-OPS-11");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByText("Only team members may open boards")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Create" })).toBeEnabled());
  });

  it("does not create on Shift+Enter", () => {
    const { api } = openDialog();

    typeTitle("Beacon from WKS-OPS-11");
    fireEvent.keyDown(titleBox(), { key: "Enter", shiftKey: true });

    expect(api.called(createPath)).toHaveLength(0);
  });

  it("closes on Cancel", () => {
    const { onClose } = openDialog();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalled();
  });

  it("uses the organization's word for an investigation", () => {
    openDialog({}, undefined, { ...me, org: { ...me.org, labels: { ...me.org.labels, investigation: "Case" } } });

    expect(screen.getByRole("heading", { name: "New case" })).toBeInTheDocument();
  });
});

describe("new investigation: existing work", () => {
  it("offers boards that look like the same work, and why", async () => {
    openDialog();

    typeTitle("Beacon to cdn-update-service");

    expect(await screen.findByText("This looks like existing work")).toBeInTheDocument();
    const first = screen.getByText(b1.title).closest<HTMLElement>(".deconf-item")!;
    expect(first).toHaveTextContent(
      "shares 203.0.113.44, cdn-update-service.net, WKS-FIN-07, 198.51.100.7 +1 · text 62% similar",
    );
    expect(screen.getByText(b3.title).closest(".deconf-item")).toHaveTextContent("text 40% similar");
    expect(screen.getByRole("button", { name: "Create anyway" })).toBeEnabled();
  });

  it("compares the title, the hypothesis and the pasted text", async () => {
    const { api } = openDialog();

    typeTitle("Kerberoasting hunt");
    fireEvent.click(screen.getByRole("tab", { name: "From a hypothesis" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Hypothesis" }), { target: { value: "Many TGS requests" } });
    typeNote("4769 events from WKS-FIN-03");

    await waitFor(() => expect(api.called(deconflictPath)).toHaveLength(1));
    expect(api.called(deconflictPath)[0]?.body).toEqual({
      title: "Kerberoasting hunt",
      summary: "Many TGS requests",
      text: "4769 events from WKS-FIN-03",
    });
  });

  it.each([
    ["a title of four letters", "Beac", ""],
    ["pasted text of six characters, without a title", "", "4769 e"],
  ])("checks %s", async (_case, title, note) => {
    const { api } = openDialog();

    typeTitle(title);
    typeNote(note);

    await waitFor(() => expect(api.called(deconflictPath)).toHaveLength(1));
  });

  it("drops the matches when the text gets too short to compare", async () => {
    openDialog();
    typeTitle("Beacon to cdn-update-service");
    await screen.findByText("This looks like existing work");

    typeTitle("Bea");

    expect(screen.queryByText("This looks like existing work")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
  });

  it("shows no matches that answer for text since cleared (regression W2-FA-16: a late answer brought them back)", async () => {
    const check = held(matches);
    const { api } = openDialog({ "POST /workspaces/:ws/investigations/deconflict": check.handler });
    typeTitle("Beacon to cdn-update-service");
    await waitFor(() => expect(api.called(deconflictPath)).toHaveLength(1), { timeout: 2000 });

    typeTitle("Bea"); // too short to compare now
    await act(() => {
      check.release(0); // the check for the longer title answers late
      return Promise.resolve();
    });

    expect(screen.queryByText("This looks like existing work")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
  });

  it("shows the matches for the newest text when an earlier check answers last (regression W2-FA-16)", async () => {
    const check = held();
    const { api } = openDialog({ "POST /workspaces/:ws/investigations/deconflict": check.handler });
    typeTitle("Beacon to cdn-update-service");
    await waitFor(() => expect(api.called(deconflictPath)).toHaveLength(1), { timeout: 2000 });
    typeTitle("Beacon to cdn-update-service from WKS-FIN-07");
    await waitFor(() => expect(api.called(deconflictPath)).toHaveLength(2), { timeout: 2000 });

    await act(() => {
      check.release(1, [nth(matches, 1)]); // the newest check answers first
      return Promise.resolve();
    });
    await act(() => {
      check.release(0, matches); // then the earlier one
      return Promise.resolve();
    });

    expect(await screen.findByText(b3.title)).toBeInTheDocument();
    expect(screen.queryByText(b1.title)).not.toBeInTheDocument();
  });

  it("keeps the last matches when a check fails", async () => {
    let checks = 0;
    const { api } = openDialog({
      "POST /workspaces/:ws/investigations/deconflict": () => (++checks > 1 ? reply(500, { detail: "Busy" }) : matches),
    });
    typeTitle("Beacon to cdn-update-service");
    await screen.findByText("This looks like existing work");

    typeTitle("Beacon to cdn-update-service.net");

    await waitFor(() => expect(api.called(deconflictPath)).toHaveLength(2));
    expect(screen.getByText(b1.title)).toBeInTheDocument();
  });

  it("joins an existing board instead, taking the pasted text along", async () => {
    const { api, onClose } = openDialog();
    typeTitle("Beacon to cdn-update-service");
    typeNote("WKS-FIN-07 → 203.0.113.44:443");

    fireEvent.click(await screen.findByRole("button", { name: "Join #1" }));

    expect(onClose).toHaveBeenCalled();
    expect(location()).toHaveTextContent(
      `/w/${wsId}/i/${b1.id}?paste=${encodeURIComponent("WKS-FIN-07 → 203.0.113.44:443")}`,
    );
    expect(api.called(createPath)).toHaveLength(0);
  });

  it("joins without a paste when nothing was pasted", async () => {
    openDialog();
    typeTitle("Beacon to cdn-update-service");

    fireEvent.click(await screen.findByRole("button", { name: "Join #3" }));

    expect(location()).toHaveTextContent(new RegExp(`^/w/${wsId}/i/${b3.id}$`));
  });

  it("creates the board linked as related to a match", async () => {
    const { api } = openDialog();
    typeTitle("Beacon to cdn-update-service");

    fireEvent.click(
      within((await screen.findByText(b1.title)).closest<HTMLElement>(".deconf-item")!).getByRole("button", {
        name: "Create and link as related",
      }),
    );

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
    expect(api.called(createPath)[0]?.body).toMatchObject({ link_to: b1.id, link_relation: "related" });
  });

  it("can't create and link before there is a title", async () => {
    openDialog();

    typeNote("WKS-FIN-07 → 203.0.113.44:443");

    expect(await screen.findAllByRole("button", { name: "Create and link as related" })).toHaveLength(2);
    expect(nth(screen.getAllByRole("button", { name: "Create and link as related" }), 0)).toBeDisabled();
  });
});

describe("new investigation: for a question on the plan", () => {
  const h = hypothesis({ tactic: "persistence", text: "The actor keeps a way back in through scheduled tasks" });
  const tasks = question({ id: "pqn_tasks", text: "Were other tasks created?", hypothesis_id: h.id });
  const loader = question({ id: "pqn_loader", text: "Is it the same loader?", hypothesis_id: h.id, level: "low" });
  const done = question({ id: "pqn_done", text: "Who opened it?", hypothesis_id: h.id, ...answered() });
  const LIST = "GET /workspaces/:ws/plan/list";
  const listed = planList({ hypotheses: [h], questions: [tasks, loader, done] });
  const preset: NewInvestigationPreset = {
    title: tasks.text,
    origin: "hypothesis",
    hypothesis: h.text,
    plan_question_id: tasks.id,
  };
  const picker = () => screen.queryByRole("combobox", { name: "The question on the plan it serves (optional)" });
  const offered = () =>
    within(picker()!)
      .getAllByRole("option")
      .map((o) => o.textContent);
  const sent = (api: ReturnType<typeof mockApi>) => nth(api.called(createPath), 0).body as CreateBody;
  const create = () => fireEvent.click(screen.getByRole("button", { name: /^Create/ }));

  it("offers the questions still to be answered, under their tactic, and none is chosen", async () => {
    openDialog({ [LIST]: listed });
    await waitFor(() => expect(picker()).toBeEnabled());

    expect(picker()).toHaveDisplayValue("None");
    expect(offered()).toEqual(["None", tasks.text, loader.text]);
    expect(within(picker()!).getByRole("group", { name: "Persistence" })).toBeInTheDocument();
  });

  it("sends the one chosen", async () => {
    const { api } = openDialog({ [LIST]: listed });
    await waitFor(() => expect(picker()).toBeEnabled());

    typeTitle("upd.exe against the loader");
    fireEvent.change(picker()!, { target: { value: loader.id } });
    create();

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
    expect(sent(api).plan_question_id).toBe(loader.id);
  });

  it("sends none when none is chosen", async () => {
    const { api } = openDialog({ [LIST]: listed });
    await waitFor(() => expect(picker()).toBeEnabled());

    typeTitle("upd.exe against the loader");
    create();

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
    expect(sent(api)).not.toHaveProperty("plan_question_id");
  });

  it("opens filled in from the question it is started from", async () => {
    const { api } = openDialog({ [LIST]: listed }, preset);

    expect(titleBox()).toHaveValue(tasks.text);
    expect(screen.getByRole("tab", { name: "From a hypothesis" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("textbox", { name: "Hypothesis" })).toHaveValue(h.text);
    await waitFor(() => expect(picker()).toHaveDisplayValue(tasks.text));
    create();

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
    expect(sent(api)).toMatchObject({
      title: tasks.text,
      origin: "hypothesis",
      hypothesis: h.text,
      plan_question_id: tasks.id,
    });
  });

  describe("from one of a question's technical questions", () => {
    const fromRow = { ...preset, title: "Any archives?", plan_row_id: "prw_1" };
    const WORKS = "It will work the technical question it is started from.";

    it("opens filled in from it, and says that it works on it", async () => {
      const { api } = openDialog({ [LIST]: listed }, fromRow);

      expect(titleBox()).toHaveValue("Any archives?");
      await waitFor(() => expect(picker()).toHaveDisplayValue(tasks.text));
      expect(screen.getByText(WORKS)).toBeInTheDocument();
      create();

      await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
      expect(sent(api)).toMatchObject({ plan_question_id: tasks.id, plan_row_id: "prw_1" });
    });

    it.each([
      { what: "another question", value: loader.id },
      { what: "none", value: "" },
    ])("doesn't work on it once $what is chosen", async ({ value }) => {
      const { api } = openDialog({ [LIST]: listed }, fromRow);
      await waitFor(() => expect(picker()).toBeEnabled());

      fireEvent.change(picker()!, { target: { value } });
      expect(screen.queryByText(WORKS)).not.toBeInTheDocument();
      create();

      await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
      expect(sent(api).plan_question_id).toBe(value || undefined);
      expect(sent(api)).not.toHaveProperty("plan_row_id");
    });
  });

  it("offers an answered question only when it is started from it", async () => {
    openDialog({ [LIST]: listed }, { ...preset, plan_question_id: done.id });

    await waitFor(() => expect(picker()).toHaveDisplayValue(done.text));
  });

  it("cuts a title that is longer than a board's may be", () => {
    openDialog({ [LIST]: listed }, { ...preset, title: "x".repeat(1000) });

    expect(titleBox()).toHaveValue("x".repeat(300));
  });

  it("lets go of a question that has left the plan", async () => {
    const { api } = openDialog({ [LIST]: listed }, { ...preset, plan_question_id: "pqn_gone" });
    await waitFor(() => expect(picker()).toBeEnabled());

    expect(picker()).toHaveDisplayValue("None");
    create();

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
    expect(sent(api)).not.toHaveProperty("plan_question_id");
  });

  it("asks nothing while the plan has no question to answer", async () => {
    openDialog({ [LIST]: planList({ hypotheses: [h], questions: [done] }) });

    await waitFor(() => expect(picker()).not.toBeInTheDocument());
  });

  it("waits for the questions without holding anything up", async () => {
    const list = held(listed);
    const { api } = openDialog({ [LIST]: list.handler });

    expect(picker()).toBeDisabled();
    expect(picker()).toHaveDisplayValue("Loading…");
    typeTitle("upd.exe against the loader");
    create();

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
  });

  it("says when the questions couldn't be loaded, and can do without", async () => {
    const { api } = openDialog({ [LIST]: reply(500, { detail: "Database unavailable" }) });

    await waitFor(() => expect(picker()).toHaveDisplayValue("Could not load the questions"), { timeout: 5000 });
    expect(picker()).toBeDisabled();
    typeTitle("upd.exe against the loader");
    create();

    await waitFor(() => expect(api.called(createPath)).toHaveLength(1));
  });

  it("cuts long words, where the list of them would be too wide", async () => {
    const long = question({ text: `Was it ${UNBROKEN} ${UNBROKEN}?`, hypothesis_id: h.id });
    openDialog({ [LIST]: planList({ hypotheses: [h], questions: [long] }) });
    await waitFor(() => expect(picker()).toBeEnabled());

    const [, option] = offered();
    expect(option).toMatch(/^Was it x+ x+…$/);
    expect(option!.length).toBeLessThan(long.text.length);
  });

  it("keeps everything when it is refused, and says why", async () => {
    const { onClose } = openDialog(
      { [LIST]: listed, "POST /workspaces/:ws/investigations": reply(404, { detail: "The question was not found" }) },
      preset,
    );
    await waitFor(() => expect(picker()).toBeEnabled());
    create();

    expect(await screen.findByText("The question was not found")).toBeInTheDocument();
    expect(titleBox()).toHaveValue(tasks.text);
    expect(picker()).toHaveDisplayValue(tasks.text);
    expect(onClose).not.toHaveBeenCalled();
  });
});
