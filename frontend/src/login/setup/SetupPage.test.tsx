import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { fmtTime } from "@shared/format";
import { failOnce, mockApi, reply } from "../../test/render";
import { SetupPage } from "./SetupPage";
import setupClosed from "../../test/fixtures/api/setup-closed.json";
import setupClosedRefused from "../../test/fixtures/api/setup-closed-refused.json";
import setupDone from "../../test/fixtures/api/setup-done.json";
import setupGone from "../../test/fixtures/api/setup-gone.json";
import setupOpen from "../../test/fixtures/api/setup-open.json";
import setupRefused from "../../test/fixtures/api/setup-refused.json";

const PASSWORD = "copper kettle harbor";
/** A request that never settles. */
const pending = (): Promise<never> => new Promise<never>(() => undefined);

/** A route that gives each answer in turn, then the last one again. */
function inTurn(...answers: unknown[]) {
  let i = 0;
  return () => answers[Math.min(i++, answers.length - 1)];
}

/** The page over the real API client, with the server's recorded answers unless `routes` says otherwise. */
function renderSetup(routes: Record<string, unknown> = {}, plainHttp = false) {
  const api = mockApi({ "GET /setup": setupOpen, "POST /setup": setupDone, ...routes });
  render(<SetupPage plainHttp={plainHttp} />);
  return { api, user: userEvent.setup({ delay: null }) };
}

/** Fill in step 1 and press Next. */
async function toAdminStep(user: UserEvent, purpose = /Real incidents/) {
  await user.type(await screen.findByLabelText("Organization name"), "Halcyon Health");
  await user.click(screen.getByRole("radio", { name: purpose }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("heading", { name: "You, the first administrator" });
}

/** Fill in step 2 and press Create. */
async function create(user: UserEvent, password = PASSWORD, confirm = password) {
  await user.type(screen.getByLabelText("Your name"), "Dana Whitfield");
  await user.type(screen.getByLabelText("Email"), "dana@halcyon.example");
  await user.type(screen.getByLabelText("Password"), password);
  await user.type(screen.getByLabelText("Password again"), confirm);
  await user.click(screen.getByRole("button", { name: "Create organization" }));
}

describe("Set up BlueMeld: open, and closed", () => {
  it("starts at the organization, and says until when the setup is open", async () => {
    renderSetup();
    expect(await screen.findByRole("heading", { name: "Your organization" })).toBeInTheDocument();
    expect(screen.getByText(/^Two steps make your organization and its first administrator\./)).toHaveTextContent(
      `The setup is open until ${fmtTime(setupOpen.closes_at, { date: false })}.`,
    );
    expect(screen.getByLabelText("Organization name")).toHaveFocus();
  });

  it("shows that it is loading until the server says whether the setup is open", () => {
    renderSetup({ "GET /setup": pending });
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByLabelText("Organization name")).not.toBeInTheDocument();
  });

  it("says why the setup closed and how to open it again, then opens once BlueMeld has restarted", async () => {
    const { user } = renderSetup({ "GET /setup": inTurn(setupClosed, setupOpen) });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The setup is closed. BlueMeld keeps it open for 15 minutes after it starts",
    );
    expect(screen.getByText("docker compose restart app")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Organization name")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByLabelText("Organization name")).toBeInTheDocument();
  });

  it("says when BlueMeld can't be reached, and tries again", async () => {
    const { user } = renderSetup({ "GET /setup": failOnce(setupOpen) });
    expect(await screen.findByText("Could not reach BlueMeld")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Organization name")).toBeInTheDocument();
  });

  it("offers the sign-in page when BlueMeld was set up before the page loaded", async () => {
    renderSetup({ "GET /setup": reply(404, setupGone) });
    expect(await screen.findByRole("alert")).toHaveTextContent(/^BlueMeld is already set up\. Someone finished/);
    expect(screen.getByRole("button", { name: "Go to sign-in" })).toBeInTheDocument();
  });

  it("warns when the page came over plain HTTP from another machine", async () => {
    renderSetup({}, true);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /came over plain HTTP from another machine, so the password you choose in step 2/,
    );
  });
});

describe("Set up BlueMeld: the organization and its admin", () => {
  it("takes the organization and the first admin, creates them, and leads on to Admin", async () => {
    const { api, user } = renderSetup();
    await toAdminStep(user, /An exercise/);
    await create(user);
    expect(await screen.findByRole("heading", { name: "BlueMeld is set up" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Halcyon Health is ready");
    expect(screen.getByRole("link", { name: /Continue to Admin/ })).toHaveAttribute("href", "/admin/");
    expect(api.called("POST /setup")[0]?.body).toEqual({
      organization: { name: "Halcyon Health", slug: "halcyon-health", purpose: "exercise" },
      admin: { name: "Dana Whitfield", email: "dana@halcyon.example", password: PASSWORD },
    });
  });

  it("keeps the slug the person typed once they type one, and refuses one that isn't valid", async () => {
    const { user } = renderSetup();
    await user.type(await screen.findByLabelText("Short name"), "Halcyon_Health!");
    await user.type(screen.getByLabelText("Organization name"), "Halcyon Health");
    expect(screen.getByLabelText("Short name")).toHaveValue("Halcyon_Health!");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Short name")).toHaveAccessibleDescription(
      expect.stringContaining("joined by single hyphens, like halcyon-health."),
    );
    expect(screen.getByRole("heading", { name: "Your organization" })).toBeInTheDocument();
  });

  it("names the review cell in the words of what the organization is for", async () => {
    const { user } = renderSetup();
    await screen.findByLabelText("Organization name");
    expect(screen.getByText(/a team's report goes to the Intel cell, then to Management/)).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /An exercise/ }));
    expect(screen.getByText(/a team's report goes to the Fusion cell, then to Management/)).toBeInTheDocument();
  });

  it("says when the passwords differ, and creates nothing", async () => {
    const { api, user } = renderSetup();
    await toAdminStep(user);
    await create(user, PASSWORD, "copper kettle harbour");
    expect(screen.getByLabelText("Password again")).toHaveAccessibleDescription(
      "The two passwords are different. Type the same password in both boxes.",
    );
    expect(api.called("POST /setup")).toHaveLength(0);
  });

  it("shows the server's refusal of a field, and stays on the step", async () => {
    const { user } = renderSetup({ "POST /setup": reply(422, setupRefused) });
    await toAdminStep(user);
    await create(user, "1qaz2wsx3edc");
    expect(await screen.findByRole("alert")).toHaveTextContent(`${setupRefused.detail}.`);
    expect(screen.getByRole("heading", { name: "You, the first administrator" })).toBeInTheDocument();
  });

  it("says how to open the setup again when it closed while the page was open, and keeps what was typed", async () => {
    const { api, user } = renderSetup({ "POST /setup": inTurn(reply(403, setupClosedRefused), setupDone) });
    await toAdminStep(user);
    await create(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `${setupClosedRefused.detail}. What you typed is still here: once BlueMeld has restarted, press Create organization again.`,
    );
    expect(screen.getByLabelText("Password")).toHaveValue(PASSWORD);
    await user.click(screen.getByRole("button", { name: "Create organization" }));
    expect(await screen.findByRole("heading", { name: "BlueMeld is set up" })).toBeInTheDocument();
    expect(api.called("POST /setup")).toHaveLength(2);
  });

  it("says the organization is being created while it is, and holds the fields", async () => {
    const { user } = renderSetup({ "POST /setup": pending });
    await toAdminStep(user);
    await create(user);
    expect(screen.getByRole("button", { name: "Creating the organization" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByLabelText("Password")).toBeDisabled();
  });

  it("goes back a step with what was typed, and has no step before the first", async () => {
    const { user } = renderSetup();
    await toAdminStep(user);
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByLabelText("Organization name")).toHaveValue("Halcyon Health");
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
  });
});

describe("Set up BlueMeld: when someone else finished first", () => {
  it.each([
    ["the create lost the race (409)", 409],
    ["the setup is gone (404)", 404],
  ])("ends the setup when %s, and offers the sign-in page", async (_, status) => {
    const { user } = renderSetup({ "POST /setup": reply(status, setupGone) });
    await toAdminStep(user);
    await create(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(/^BlueMeld is already set up\. Someone finished/);
    expect(screen.getByRole("button", { name: "Go to sign-in" })).toBeInTheDocument();
  });
});

describe("Set up BlueMeld: the keyboard", () => {
  it("can be done without a mouse, the focus starting each step at its title", async () => {
    const { api, user } = renderSetup();
    expect(await screen.findByLabelText("Organization name")).toHaveFocus();
    await user.keyboard("Halcyon Health");
    await user.tab();
    await user.tab();
    expect(screen.getByRole("radio", { name: /Real incidents/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: /An exercise/ })).toBeChecked();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("heading", { name: "You, the first administrator" })).toHaveFocus());
    for (const [label, text] of [
      ["Your name", "Dana Whitfield"],
      ["Email", "dana@halcyon.example"],
      ["Password", PASSWORD],
      ["Password again", PASSWORD],
    ] as const) {
      await user.tab();
      expect(screen.getByLabelText(label)).toHaveFocus();
      await user.keyboard(text);
    }
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "BlueMeld is set up" })).toBeInTheDocument();
    expect(api.called("POST /setup")[0]?.body).toMatchObject({ organization: { purpose: "exercise" } });
  });
});
