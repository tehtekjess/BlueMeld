import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply, type ApiCall } from "../../test/render";
import { RequirementsPage } from "./RequirementsPage";
import detailSample from "../../test/fixtures/api/intel-requirement.json";
import listSample from "../../test/fixtures/api/management-requirements.json";
import suggestionsSample from "../../test/fixtures/api/management-requirement-suggestions.json";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import meManagement from "../../test/fixtures/api/me-management.json";
import teamsSample from "../../test/fixtures/api/teams.json";
import type { Me, Requirement, RequirementDetail, SuggestedRequirement, Team } from "@shared/types";

const recorded = listSample as unknown as Requirement[];
const detail = detailSample as unknown as RequirementDetail;
const [first, second] = recorded as [Requirement, Requirement, ...Requirement[]];
const closed: Requirement = { ...second, id: "req_closed", text: "Was the backup server touched?", status: "closed" };
const intel = meIntelLead as unknown as Me;
const management = meManagement as unknown as Me;
const suggestion = (suggestionsSample as unknown as SuggestedRequirement[])[0]!;
const teams = teamsSample as unknown as Team[];
const [team1] = teams as [Team, ...Team[]];
const KEY = ["test", "requirements"] as const;

function open(rows: Requirement[] = recorded, who: Me = intel, routes: Record<string, unknown> = {}) {
  const api = mockApi({
    "GET /requirements": rows,
    "GET /requirements/suggestions": [], // before /:id, which would match it
    "GET /requirements/:id": detail,
    "GET /teams": teams,
    ...routes,
  });
  renderPage(<RequirementsPage listKey={KEY} adds={who === management} />, { me: who, path: "/requirements" });
  return api;
}

/** A server that keeps the order it is sent, and answers the list in it. */
function ordering(rows: Requirement[]): Record<string, unknown> {
  let now = [...rows];
  return {
    "GET /requirements": () => now,
    "PUT /requirements/order": (call: ApiCall) => {
      const { ids } = call.body as { ids: string[] };
      now = ids.map((id) => now.find((r) => r.id === id)!);
      return { ok: true };
    },
  };
}

/** The requirements' texts, in the order the page lists them. */
const shownOrder = (): string[] =>
  screen
    .getAllByRole("listitem")
    .map((li) => li.querySelector(".req-text")?.textContent ?? "")
    .filter(Boolean);

/** The row of the requirement whose text is `text`. */
async function rowOf(text: string): Promise<HTMLElement> {
  return (await screen.findByText(text)).closest<HTMLElement>("li")!;
}

describe("Requirements page", () => {
  it("lists the requirements in order, numbered, each with where it stands and its answer", async () => {
    open();

    const row = await rowOf(first.text);
    expect(within(row).getByText("1")).toBeInTheDocument();
    expect(within(row).getByText("Answered")).toBeInTheDocument();
    expect(within(row).getByText(first.answer!.text)).toBeInTheDocument();
    expect(within(row).getByText(/^High confidence · Ian Walsh · answered /)).toBeInTheDocument();
    expect(
      within(await rowOf(second.text)).getByText("No answer for the incident yet · Blue team 1 has its own answer."),
    ).toBeInTheDocument();
  });

  it("names the teams with answers of their own, beside the incident's answer or in its place", async () => {
    const [a, b] = [
      { id: "ws_a", name: "Blue team 1" },
      { id: "ws_b", name: "Blue team 2" },
    ];
    const third = { ...second, id: "req_3", text: "How did they get in?", teams_answered: [] };
    open([
      { ...first, teams_answered: [a, b] },
      { ...second, teams_answered: [a, b, { id: "ws_c", name: "C" }] },
      third,
    ]);

    expect(
      within(await rowOf(first.text)).getByText(/· Blue team 1 and Blue team 2 have their own answers$/),
    ).toBeInTheDocument();
    expect(
      within(await rowOf(second.text)).getByText(
        "No answer for the incident yet · 3 blue teams have their own answers.",
      ),
    ).toBeInTheDocument();
    expect(within(await rowOf(third.text)).getByText("Not answered yet.")).toBeInTheDocument();
  });

  it("puts the closed requirements apart, to be opened again", async () => {
    const api = open([first, closed], intel, { "PATCH /requirements/:id": { ...closed, status: "open" } });

    const row = await rowOf(closed.text);
    expect(within(screen.getByRole("heading", { name: "Closed" }).closest("section")!).getByText(closed.text));
    await userEvent.click(within(row).getByRole("button", { name: "Open again" }));

    await waitFor(() => expect(api.called(`PATCH /requirements/${closed.id}`)[0]?.body).toEqual({ status: "open" }));
  });

  it("adds a requirement from a starter, with why it matters, as Management", async () => {
    const api = open([], management, { "POST /requirements": first });

    await userEvent.click((await screen.findAllByRole("button", { name: "Add a requirement" }))[0]!);
    await userEvent.click(screen.getByRole("button", { name: "How did they get in?" }));
    await userEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(api.called("POST /requirements")[0]?.body).toEqual({
        text: "How did they get in?",
        why: "Which control to fix first, so they can't come back the same way.",
      }),
    );
    expect(await screen.findByText("Requirement added")).toBeInTheDocument();
  });

  it("offers no starter the list already holds", async () => {
    open([first], management);

    await userEvent.click(await screen.findByRole("button", { name: "Add a requirement" }));

    expect(screen.queryByRole("button", { name: first.text })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Is the actor still active?" })).toBeInTheDocument();
  });

  it("moves a requirement down the list, and shows it moved", async () => {
    const api = open(recorded, intel, ordering(recorded));

    await userEvent.click(within(await rowOf(first.text)).getByRole("button", { name: "Move down" }));

    const ids = recorded.map((r) => r.id);
    await waitFor(() =>
      expect(api.called("PUT /requirements/order")[0]?.body).toEqual({ ids: [ids[1], ids[0], ...ids.slice(2)] }),
    );
    expect(shownOrder().slice(0, 2)).toEqual([second.text, first.text]);
    expect(within(await rowOf(first.text)).getByRole("button", { name: "Move up" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("builds each quick move on the one before", async () => {
    const api = open(recorded, intel, ordering(recorded));
    const down = async () =>
      userEvent.click(within(await rowOf(first.text)).getByRole("button", { name: "Move down" }));

    await down();
    await down();

    const ids = recorded.map((r) => r.id);
    await waitFor(() => expect(api.called("PUT /requirements/order")).toHaveLength(2));
    expect(api.called("PUT /requirements/order")[1]?.body).toEqual({ ids: [ids[1], ids[2], ids[0], ...ids.slice(3)] });
    await waitFor(() => expect(shownOrder().indexOf(first.text)).toBe(2));
  });

  it("offers Move up on the first requirement disabled, and it does nothing", async () => {
    const api = open(recorded, intel, ordering(recorded));

    const up = within(await rowOf(first.text)).getByRole("button", { name: "Move up" });
    await userEvent.click(up);

    expect(up).toHaveAttribute("aria-disabled", "true");
    expect(api.called("PUT /requirements/order")).toHaveLength(0);
  });

  it("puts a refused move back as the server has it", async () => {
    const api = open(recorded, intel, {
      "PUT /requirements/order": reply(422, { detail: "List every requirement that is not closed, once each" }),
    });

    await userEvent.click(within(await rowOf(first.text)).getByRole("button", { name: "Move down" }));

    expect(await screen.findByText("List every requirement that is not closed, once each")).toBeInTheDocument();
    await waitFor(() => expect(api.called("GET /requirements")).toHaveLength(2));
    await waitFor(() => expect(shownOrder()[0]).toBe(first.text));
  });

  it("edits a requirement's reason", async () => {
    const api = open(recorded, intel, { "PATCH /requirements/:id": first });

    await userEvent.click(within(await rowOf(first.text)).getByRole("button", { name: "Edit" }));
    const why = screen.getByRole("textbox", { name: "Why it matters (optional)" });
    await userEvent.clear(why);
    await userEvent.type(why, "The regulator's 72 hours");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.called(`PATCH /requirements/${first.id}`)[0]?.body).toEqual({
        text: first.text,
        why: "The regulator's 72 hours",
      }),
    );
    expect(await screen.findByText("Requirement saved")).toBeInTheDocument();
  });

  it("closes a requirement", async () => {
    const api = open(recorded, management, { "PATCH /requirements/:id": { ...second, status: "closed" } });

    await userEvent.click(within(await rowOf(second.text)).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(api.called(`PATCH /requirements/${second.id}`)[0]?.body).toEqual({ status: "closed" }));
  });

  it("can't add or approve a twenty-first requirement, and says why", async () => {
    const twenty = Array.from({ length: 20 }, (_, n) => ({ ...first, id: `req_${n}`, text: `Requirement ${n}?` }));
    open(twenty, management, { "GET /requirements/suggestions": [suggestion] });

    const add = await screen.findByRole("button", { name: "Add a requirement" });
    await screen.findByText("Requirement 19?");
    expect(add).toBeDisabled();
    const why = "The list is full at 20. Close a requirement to add or approve another.";
    expect(add).toHaveAttribute("title", why);
    expect(screen.getByText(why)).toBeInTheDocument(); // under the title, and nowhere else
    const waiting = await screen.findByRole("region", { name: "Waiting for approval (1)" });
    expect(within(waiting).getByText("Approved requirements join the end of the list.")).toBeInTheDocument();
    const approve = within(waiting).getByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAttribute("title", why);
  });

  it("lets the Intel cell suggest one while the list is full: a suggestion waits off the list", async () => {
    const twenty = Array.from({ length: 20 }, (_, n) => ({ ...first, id: `req_${n}`, text: `Requirement ${n}?` }));
    open(twenty, intel);

    await screen.findByText("Requirement 19?");
    expect(screen.getByRole("button", { name: "Suggest a requirement" })).toBeEnabled();
  });

  it("asks whom an answer is for only when there is more than one team", async () => {
    open(recorded, intel, { "GET /teams": [team1] });

    await userEvent.click(within(await rowOf(second.text)).getByRole("button", { name: "Answer" }));

    expect(screen.getByRole("textbox", { name: "Answer" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "For" })).not.toBeInTheDocument();
  });

  it("lets the Intel cell answer, with how sure it is", async () => {
    const api = open(recorded, intel, { "POST /requirements/:id/answer": { ...second, status: "answered" } });

    await userEvent.click(within(await rowOf(second.text)).getByRole("button", { name: "Answer" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Answer" }), "No beacons since Tuesday.");
    await userEvent.click(screen.getByRole("tab", { name: "High confidence" }));
    await userEvent.click(screen.getByRole("button", { name: "Save the answer" }));

    await waitFor(() =>
      expect(api.called(`POST /requirements/${second.id}/answer`)[0]?.body).toEqual({
        text: "No beacons since Tuesday.",
        confidence: "high",
        workspace_id: null,
      }),
    );
  });

  it("lets Management answer for one team, starting from that team's answer", async () => {
    const forTeam = { ...detail.answers[0]!, text: "Not over this team's proxy.", workspace: team1 };
    const history: RequirementDetail = { ...detail, answers: [forTeam, ...detail.answers] };
    const api = open(recorded, management, {
      "GET /requirements/:id": history,
      "POST /requirements/:id/answer": first,
    });

    await userEvent.click(within(await rowOf(first.text)).getByRole("button", { name: "Answer again" }));
    const box = screen.getByRole("textbox", { name: "Answer" });
    expect(box).toHaveValue(first.answer!.text);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "For" }), team1.name);
    await waitFor(() => expect(box).toHaveValue("Not over this team's proxy."));
    await userEvent.type(box, " Nor over DNS.");
    await userEvent.click(screen.getByRole("button", { name: "Save the answer" }));

    await waitFor(() =>
      expect(api.called(`POST /requirements/${first.id}/answer`)[0]?.body).toEqual({
        text: "Not over this team's proxy. Nor over DNS.",
        confidence: "high",
        workspace_id: team1.id,
      }),
    );
  });

  it("titles the answer dialog as its button says, whoever the answer is for", async () => {
    const forTeam = { ...detail.answers[0]!, text: "Quiet on this team's hosts.", workspace: team1 };
    open(recorded, intel, { "GET /requirements/:id": { ...detail, answers: [forTeam] } });

    await userEvent.click(within(await rowOf(second.text)).getByRole("button", { name: "Answer" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "For" }), team1.name);

    const dialog = screen.getByRole("dialog", { name: "Answer the requirement" });
    await waitFor(() => expect(within(dialog).getByRole("textbox", { name: "Answer" })).toHaveValue(forTeam.text));
    expect(within(dialog).getByText("The answer it replaces stays in the requirement's history.")).toBeInTheDocument();
  });

  it("keeps the words typed when whom the answer is for changes", async () => {
    open(recorded, intel);

    await userEvent.click(within(await rowOf(second.text)).getByRole("button", { name: "Answer" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Answer" }), "Quiet since Tuesday.");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "For" }), team1.name);

    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("Quiet since Tuesday.");
  });

  it("lets the Intel cell suggest a requirement, and says Management approves it", async () => {
    const api = open(recorded, intel, { "POST /requirements": { ...second, status: "suggested" } });

    await userEvent.click(await screen.findByRole("button", { name: "Suggest a requirement" }));
    expect(screen.getByText("Management approves it before it joins the list.")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "What needs to be known" }), "Did they reach backups?");
    await userEvent.click(screen.getByRole("button", { name: "Send for approval" }));

    await waitFor(() => expect(api.called("POST /requirements")).toHaveLength(1));
    expect(await screen.findByText("Requirement sent for approval")).toBeInTheDocument();
  });

  it("lists the suggestions waiting, for Management to approve or decline", async () => {
    const api = open(recorded, management, {
      "GET /requirements/suggestions": [suggestion],
      "POST /requirements/:id/approve": { ...second, id: suggestion.id },
    });

    const waiting = await screen.findByRole("region", { name: "Waiting for approval (1)" });
    expect(within(waiting).getByText(suggestion.text)).toBeInTheDocument();
    expect(within(waiting).getByText(/^Suggested by Lee Park, /)).toBeInTheDocument();
    expect(within(waiting).getByRole("button", { name: "Decline" })).toBeInTheDocument();
    await userEvent.click(within(waiting).getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(api.called(`POST /requirements/${suggestion.id}/approve`)).toHaveLength(1));
    expect(await screen.findByText("Requirement approved: it is on the list")).toBeInTheDocument();
  });

  it("shows the first three suggestions waiting, and all of them on request", async () => {
    const five = Array.from({ length: 5 }, (_, n) => ({ ...suggestion, id: `req_s${n}`, text: `Suggestion ${n}?` }));
    open(recorded, management, { "GET /requirements/suggestions": five });

    const waiting = await screen.findByRole("region", { name: "Waiting for approval (5)" });
    expect(within(waiting).getAllByRole("listitem")).toHaveLength(3);
    await userEvent.click(within(waiting).getByRole("button", { name: "Show all 5" }));
    expect(within(waiting).getAllByRole("listitem")).toHaveLength(5);
    expect(within(waiting).queryByText("Waiting for approval", { selector: ".badge" })).not.toBeInTheDocument();
  });

  it("lets whoever suggested a requirement withdraw it, and nobody else", async () => {
    const own = { ...suggestion, by: { id: intel.user.id, name: intel.user.name } };
    const other = { ...suggestion, id: "req_other", text: "Is the VPN affected?" };
    const api = open(recorded, intel, {
      "GET /requirements/suggestions": [own, other],
      "POST /requirements/:id/withdraw": { ok: true },
    });

    const mine = (await screen.findByText(own.text)).closest<HTMLElement>("li")!;
    expect(within(mine).getByText(/^Suggested by you, /)).toBeInTheDocument();
    expect(within((await screen.findByText(other.text)).closest("li")!).queryByRole("button")).toBeNull();
    await userEvent.click(within(mine).getByRole("button", { name: "Withdraw" }));

    await waitFor(() => expect(api.called(`POST /requirements/${own.id}/withdraw`)).toHaveLength(1));
  });

  it("opens a requirement's answers and the questions filed under it", async () => {
    const withFiled: RequirementDetail = {
      ...detail,
      filed: [
        {
          id: "qst_1",
          text: "Large uploads since Tuesday?",
          status: "cant",
          workspace: { id: "ws_1", name: "Blue team 1" },
          created_at: detail.created_at,
          answered_at: detail.created_at,
        },
      ],
    };
    const api = open(recorded, intel, { "GET /requirements/:id": withFiled });

    await userEvent.click(within(await rowOf(first.text)).getByRole("button", { name: /The answers so far/ }));

    expect(await screen.findByText("Large uploads since Tuesday?")).toBeInTheDocument();
    expect(screen.getByText(/Blue team 1 · can't be answered/)).toBeInTheDocument();
    expect(screen.getByText(/ · current$/)).toBeInTheDocument();
    expect(api.called(`GET /requirements/${first.id}`)).toHaveLength(1);
  });

  it("says whom each answer is for once a team has its own, and which are current", async () => {
    const [incident] = detail.answers as [RequirementDetail["answers"][number]];
    const answers = [
      { ...incident, text: "Only DNS from this team.", workspace: team1 },
      { ...incident, text: "Nothing from this team.", workspace: team1 },
      incident,
    ];
    open(recorded, intel, { "GET /requirements/:id": { ...detail, answers } });

    await userEvent.click(within(await rowOf(first.text)).getByRole("button", { name: /The answers so far/ }));

    const metas = (await screen.findAllByText(/ · for /)).map((m) => m.textContent);
    expect(metas).toEqual([
      expect.stringMatching(new RegExp(`· for ${team1.name} · current$`)),
      expect.stringMatching(new RegExp(`· for ${team1.name}$`)),
      expect.stringMatching(/· for the incident · current$/),
    ]);
  });

  it("explains requirements when there are none", async () => {
    open([]);

    expect(await screen.findByText("No requirements yet")).toBeInTheDocument();
    expect(screen.getByText(/Keep the list short, three to seven/)).toBeInTheDocument();
  });
});
