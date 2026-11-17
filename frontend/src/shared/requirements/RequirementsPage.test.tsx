import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply, type ApiCall } from "../../test/render";
import { RequirementsPage } from "./RequirementsPage";
import detailSample from "../../test/fixtures/api/intel-requirement.json";
import listSample from "../../test/fixtures/api/management-requirements.json";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import meManagement from "../../test/fixtures/api/me-management.json";
import type { Me, Requirement, RequirementDetail } from "@shared/types";

const recorded = listSample as unknown as Requirement[];
const detail = detailSample as unknown as RequirementDetail;
const [first, second] = recorded as [Requirement, Requirement, ...Requirement[]];
const closed: Requirement = { ...second, id: "req_closed", text: "Was the backup server touched?", status: "closed" };
const intel = meIntelLead as unknown as Me;
const management = meManagement as unknown as Me;
const KEY = ["test", "requirements"] as const;

function open(rows: Requirement[] = recorded, who: Me = intel, routes: Record<string, unknown> = {}) {
  const api = mockApi({ "GET /requirements": rows, "GET /requirements/:id": detail, ...routes });
  renderPage(<RequirementsPage listKey={KEY} canAnswer={who === intel} />, { me: who, path: "/requirements" });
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
    expect(within(await rowOf(second.text)).getByText("Not answered yet.")).toBeInTheDocument();
  });

  it("puts the closed requirements apart, to be opened again", async () => {
    const api = open([first, closed], intel, { "PATCH /requirements/:id": { ...closed, status: "open" } });

    const row = await rowOf(closed.text);
    expect(within(screen.getByRole("heading", { name: "Closed" }).closest("section")!).getByText(closed.text));
    await userEvent.click(within(row).getByRole("button", { name: "Open again" }));

    await waitFor(() => expect(api.called(`PATCH /requirements/${closed.id}`)[0]?.body).toEqual({ status: "open" }));
  });

  it("adds a requirement from a starter, with why it matters", async () => {
    const api = open([], intel, { "POST /requirements": first });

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
    open([first]);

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
    const why = screen.getByRole("textbox", { name: "Why it matters" });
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

  it("can't add a twenty-first requirement", async () => {
    const twenty = Array.from({ length: 20 }, (_, n) => ({ ...first, id: `req_${n}`, text: `Requirement ${n}?` }));
    open(twenty);

    const add = await screen.findByRole("button", { name: "Add a requirement" });
    await screen.findByText("Requirement 19?");
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute("title", "Keep to 20 requirements: close one first");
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
      }),
    );
  });

  it("gives Management no Answer button", async () => {
    open(recorded, management);

    const row = await rowOf(second.text);
    expect(within(row).queryByRole("button", { name: "Answer" })).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Close" })).toBeInTheDocument();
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

  it("explains requirements when there are none", async () => {
    open([]);

    expect(await screen.findByText("No requirements yet")).toBeInTheDocument();
    expect(screen.getByText(/Keep the list short, three to seven/)).toBeInTheDocument();
  });
});
