import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { mockApi, reply } from "../../test/render";
import { SetupPage } from "./SetupPage";
import setupClosed from "../../test/fixtures/api/setup-closed.json";
import setupCodeRight from "../../test/fixtures/api/setup-code-right.json";
import setupCodeThrottled from "../../test/fixtures/api/setup-code-throttled.json";
import setupCodeWrong from "../../test/fixtures/api/setup-code-wrong.json";
import setupDone from "../../test/fixtures/api/setup-done.json";
import setupRefused from "../../test/fixtures/api/setup-refused.json";

const CODE = "K7QM-4TXR-9WHC";
const PASSWORD = "copper kettle harbor";
/** A request that never settles. */
const pending = (): Promise<never> => new Promise<never>(() => undefined);

/** The page over the real API client, with the server's recorded answers unless `routes` says otherwise. */
function renderSetup(routes: Record<string, unknown> = {}, plainHttp = false) {
  const api = mockApi({ "POST /setup/code": setupCodeRight, "POST /setup": setupDone, ...routes });
  render(<SetupPage plainHttp={plainHttp} />);
  return { api, user: userEvent.setup({ delay: null }) };
}

/** Type the code and press Next. */
async function sendCode(user: UserEvent, code = CODE) {
  await user.type(screen.getByLabelText("Setup code"), code);
  await user.click(screen.getByRole("button", { name: "Next" }));
}

/** Pass step 1 and fill in step 2, then press Next. */
async function toAdminStep(user: UserEvent, purpose = /Real incidents/) {
  await sendCode(user);
  await user.type(await screen.findByLabelText("Organization name"), "Halcyon Health");
  await user.click(screen.getByRole("radio", { name: purpose }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("heading", { name: "You, the first administrator" });
}

/** Fill in step 3 and press Create. */
async function create(user: UserEvent, password = PASSWORD, confirm = password) {
  await user.type(screen.getByLabelText("Your name"), "Dana Whitfield");
  await user.type(screen.getByLabelText("Email"), "dana@halcyon.example");
  await user.type(screen.getByLabelText("Password"), password);
  await user.type(screen.getByLabelText("Password again"), confirm);
  await user.click(screen.getByRole("button", { name: "Create organization" }));
}

describe("Set up BlueMeld: the code", () => {
  it("says where to find the code, and keeps Next off until the code is whole", async () => {
    const { user } = renderSetup();
    expect(screen.getByRole("heading", { name: "The setup code" })).toBeInTheDocument();
    expect(screen.getByText("docker compose logs app")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    await user.type(screen.getByLabelText("Setup code"), "k7qm4txr9wh");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    await user.type(screen.getByLabelText("Setup code"), "c");
    expect(screen.getByLabelText("Setup code")).toHaveValue(CODE);
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("asks the server about the code, and shows the check under way", async () => {
    const { api, user } = renderSetup({ "POST /setup/code": pending });
    await sendCode(user);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(api.called("POST /setup/code")[0]?.body).toEqual({ code: CODE });
    expect(screen.getByRole("heading", { name: "The setup code" })).toBeInTheDocument();
  });

  it.each([
    ["wrong", 422, setupCodeWrong],
    ["refused after too many wrong ones", 429, setupCodeThrottled],
  ])("stays on the code when it is %s, says why, and keeps what was typed", async (_, status, body) => {
    const { user } = renderSetup({ "POST /setup/code": reply(status, body) });
    await sendCode(user, "K7QM4TXR9WHD");
    expect(await screen.findByRole("alert")).toHaveTextContent(`${body.detail}.`);
    expect(screen.getByLabelText("Setup code")).toHaveValue("K7QM-4TXR-9WHD");
    expect(screen.getByRole("heading", { name: "The setup code" })).toBeInTheDocument();
  });

  it("warns when the page came over plain HTTP from another machine", () => {
    renderSetup({}, true);
    expect(screen.getByRole("alert")).toHaveTextContent(/came over plain HTTP from another machine/);
  });
});

describe("Set up BlueMeld: the organization and its admin", () => {
  it("takes the code, the organization and the first admin, creates them, and leads on to Admin", async () => {
    const { api, user } = renderSetup();
    await toAdminStep(user, /An exercise/);
    await create(user);
    expect(await screen.findByRole("heading", { name: "BlueMeld is set up" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Halcyon Health is ready");
    expect(screen.getByRole("link", { name: /Continue to Admin/ })).toHaveAttribute("href", "/admin/");
    expect(api.called("POST /setup")[0]?.body).toEqual({
      code: CODE,
      organization: { name: "Halcyon Health", slug: "halcyon-health", purpose: "exercise" },
      admin: { name: "Dana Whitfield", email: "dana@halcyon.example", password: PASSWORD },
    });
  });

  it("keeps the slug the person typed once they type one, and refuses one that isn't valid", async () => {
    const { user } = renderSetup();
    await sendCode(user);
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
    await sendCode(user);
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

  it("says the organization is being created while it is, and holds the fields", async () => {
    const { user } = renderSetup({ "POST /setup": pending });
    await toAdminStep(user);
    await create(user);
    expect(screen.getByRole("button", { name: "Creating the organization" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByLabelText("Password")).toBeDisabled();
  });

  it("goes back a step with what was typed", async () => {
    const { user } = renderSetup();
    await toAdminStep(user);
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByLabelText("Organization name")).toHaveValue("Halcyon Health");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.getByLabelText("Setup code")).toHaveValue(CODE));
  });
});

describe("Set up BlueMeld: when someone else finished first", () => {
  it.each([
    ["the create lost the race (409)", "POST /setup", 409],
    ["the setup is gone (404)", "POST /setup", 404],
    ["the setup was gone before the code was checked (404)", "POST /setup/code", 404],
  ])("ends the setup when %s, and offers the sign-in page", async (_, route, status) => {
    const { user } = renderSetup({ [route]: reply(status, setupClosed) });
    if (route === "POST /setup") {
      await toAdminStep(user);
      await create(user);
    } else await sendCode(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(/^BlueMeld is already set up\. Someone finished/);
    expect(screen.getByRole("button", { name: "Go to sign-in" })).toBeInTheDocument();
  });
});

describe("Set up BlueMeld: the keyboard", () => {
  it("can be done without a mouse, the focus starting each step at its title", async () => {
    const { api, user } = renderSetup();
    expect(screen.getByLabelText("Setup code")).toHaveFocus();
    await user.keyboard("k7qm4txr9whc{Enter}");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Your organization" })).toHaveFocus());
    await user.tab();
    expect(screen.getByLabelText("Organization name")).toHaveFocus();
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
