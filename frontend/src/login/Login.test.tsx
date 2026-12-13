import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_LABELS, failOnce, makeMe, mockApi, reply } from "../test/render";
import type * as destinationModule from "./destination";
import { go } from "./destination";
import { Login } from "./Login";
import meGold from "../test/fixtures/api/me-gold.json";
import type { Labels, Me } from "@shared/types";

vi.mock("./destination", async (importOriginal) => ({
  ...(await importOriginal<typeof destinationModule>()),
  go: vi.fn(),
}));

const twoAreas = makeMe({ apps: ["investigator", "intel"], org_roles: ["intel"] });
const passwordOnly = { oidc: false, multi_org: false, demo: false };
const signedOut = reply(401, { detail: "Not signed in" });
/** A request that never settles. */
const pending = (): Promise<never> => new Promise<never>(() => undefined);
const unreachable = (): never => {
  throw new TypeError("Failed to fetch");
};
/** The demo organization, which renames the teams, the Intel cell and Gold. */
const demoOrg = (meGold as unknown as Me).org;
const blankLabels = Object.fromEntries(Object.keys(DEFAULT_LABELS).map((k) => [k, ""])) as unknown as Labels;

beforeEach(() => {
  vi.mocked(go).mockClear();
  window.history.replaceState({}, "", "/");
});

/** Fill in the form and press Sign in. */
async function signIn(email = "lee@demo.test", password = "bluemeld") {
  const user = userEvent.setup({ delay: null });
  await user.type(screen.getByLabelText("Email"), email);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

/** Render the page for someone already signed in, and wait for the area picker. */
async function renderPicker(me: Me) {
  mockApi({ "GET /auth/config": passwordOnly, "GET /me": me });
  render(<Login />);
  await screen.findByText(`Welcome, ${me.user.name}`);
}

describe("sign-in page: signing in", () => {
  it("sends the email and password, and no organization on a single-organization server", async () => {
    const api = mockApi({ "GET /auth/config": passwordOnly, "GET /me": signedOut, "POST /auth/login": twoAreas });
    render(<Login />);

    await signIn("lee@demo.test", "bluemeld");

    await waitFor(() => expect(api.called("POST /auth/login")).toHaveLength(1));
    expect(api.called("POST /auth/login")[0]?.body).toEqual({ email: "lee@demo.test", password: "bluemeld" });
  });

  it("asks for the organization on a server that hosts several, and sends it", async () => {
    const api = mockApi({
      "GET /auth/config": { oidc: false, multi_org: true },
      "GET /me": signedOut,
      "POST /auth/login": twoAreas,
    });
    render(<Login />);
    await userEvent.type(await screen.findByLabelText("Organization"), "demo", { delay: null });

    await signIn();

    await waitFor(() => expect(api.called("POST /auth/login")).toHaveLength(1));
    expect(api.called("POST /auth/login")[0]?.body).toEqual({
      email: "lee@demo.test",
      password: "bluemeld",
      org: "demo",
    });
  });

  it("offers single sign-on when the server has it", async () => {
    mockApi({ "GET /auth/config": { oidc: true, multi_org: false }, "GET /me": signedOut });
    render(<Login />);

    expect(await screen.findByRole("link", { name: "Sign in with SSO" })).toHaveAttribute(
      "href",
      "/v1/auth/oidc/start",
    );
  });

  it("offers password sign-in only, and still signs in, when the sign-in options fail to load", async () => {
    const api = mockApi({
      "GET /auth/config": reply(500, { detail: "Internal Server Error" }),
      "GET /me": signedOut,
      "POST /auth/login": makeMe({ apps: ["gold"] }),
    });
    render(<Login />);
    await waitFor(() => expect(api.called("GET /auth/config")).toHaveLength(1));

    await signIn();

    await waitFor(() => expect(go).toHaveBeenCalledWith("/gold/"));
    expect(screen.queryByRole("link", { name: "Sign in with SSO" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Organization")).not.toBeInTheDocument();
  });

  it("says single sign-on options could not be loaded, and why, when the sign-in options fail", async () => {
    mockApi({ "GET /auth/config": reply(503, { detail: "Service unavailable" }), "GET /me": signedOut });

    render(<Login />);

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("Single sign-on options could not be loaded (Service unavailable)");
    expect(notice).toHaveTextContent("You can still sign in with your password.");
    expect(screen.getByLabelText("Password")).toBeEnabled();
  });

  it("loads the sign-in options again on Try again, and then offers single sign-on", async () => {
    const api = mockApi({ "GET /auth/config": failOnce({ oidc: true, multi_org: false }), "GET /me": signedOut });
    render(<Login />);
    const notice = await screen.findByRole("alert");

    await userEvent.click(within(notice).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("link", { name: "Sign in with SSO" })).toBeInTheDocument();
    expect(api.called("GET /auth/config")).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the notice when Try again fails too", async () => {
    const api = mockApi({ "GET /auth/config": reply(500, { detail: "Still down" }), "GET /me": signedOut });
    render(<Login />);

    await userEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(api.called("GET /auth/config")).toHaveLength(2));
    expect(await screen.findByRole("alert")).toHaveTextContent("Still down");
  });

  it("shows no notice when the sign-in options load", async () => {
    mockApi({ "GET /auth/config": { oidc: true, multi_org: false }, "GET /me": signedOut });
    render(<Login />);

    await screen.findByRole("link", { name: "Sign in with SSO" });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says it is signing in, and disables the button, while the request is under way", async () => {
    mockApi({ "GET /auth/config": passwordOnly, "GET /me": signedOut, "POST /auth/login": pending });
    render(<Login />);

    await signIn();

    expect(await screen.findByRole("button", { name: "Signing in…" })).toBeDisabled();
  });

  it("signs in once when the form is submitted twice (regression: a second Enter posted again)", async () => {
    const api = mockApi({ "GET /auth/config": passwordOnly, "GET /me": signedOut, "POST /auth/login": pending });
    render(<Login />);
    const form = (await screen.findByRole("button", { name: "Sign in" })).closest("form")!;

    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(api.called("POST /auth/login")).toHaveLength(1);
  });

  it.each([
    [401, { detail: "Invalid email or password" }, "Invalid email or password"],
    [
      429,
      { detail: "Too many failed sign-ins; try again in 15 minutes" },
      "Too many failed sign-ins; try again in 15 minutes",
    ],
    [
      422,
      { detail: [{ loc: ["body", "email"], msg: "value is not a valid email address" }] },
      "value is not a valid email address",
    ],
    [500, { detail: "Internal Server Error" }, "Internal Server Error"],
  ])("shows why signing in failed (%i) and lets the user try again", async (status, body, message) => {
    mockApi({ "GET /auth/config": passwordOnly, "GET /me": signedOut, "POST /auth/login": reply(status, body) });
    render(<Login />);

    await signIn();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(go).not.toHaveBeenCalled();
  });

  it("says the request failed when the server cannot be reached", async () => {
    mockApi({ "GET /auth/config": passwordOnly, "GET /me": signedOut, "POST /auth/login": unreachable });
    render(<Login />);

    await signIn();

    expect(await screen.findByText("Failed to fetch")).toBeInTheDocument();
  });

  it("clears the last failure when the user tries again", async () => {
    mockApi({
      "GET /auth/config": passwordOnly,
      "GET /me": signedOut,
      "POST /auth/login": reply(401, { detail: "Invalid email or password" }),
    });
    render(<Login />);
    await signIn();
    await screen.findByText("Invalid email or password");
    mockApi({ "POST /auth/login": pending });

    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(screen.queryByText("Invalid email or password")).not.toBeInTheDocument();
  });

  it("goes straight to the user's only area after signing in", async () => {
    mockApi({
      "GET /auth/config": passwordOnly,
      "GET /me": signedOut,
      "POST /auth/login": makeMe({ apps: ["gold"] }),
    });
    render(<Login />);

    await signIn();

    await waitFor(() => expect(go).toHaveBeenCalledWith("/gold/"));
  });

  it("sends someone already signed in to their only area, replacing the sign-in page", async () => {
    mockApi({ "GET /auth/config": passwordOnly, "GET /me": makeMe({ apps: ["management"] }) });
    render(<Login />);

    await waitFor(() => expect(go).toHaveBeenCalledWith("/management/", true));
  });

  it("keeps the form when the session check cannot reach the server", async () => {
    const api = mockApi({ "GET /auth/config": passwordOnly, "GET /me": unreachable });
    render(<Login />);

    await waitFor(() => expect(api.called("GET /me")).toHaveLength(1));

    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(go).not.toHaveBeenCalled();
  });

  it("fills the form from a demo account when the server is in demo mode", async () => {
    mockApi({ "GET /auth/config": { ...passwordOnly, demo: true }, "GET /me": signedOut });
    render(<Login />);

    await userEvent.click(await screen.findByRole("button", { name: /mara@demo\.test/ }));

    expect(screen.getByLabelText("Email")).toHaveValue("mara@demo.test");
    expect(screen.getByLabelText("Password")).toHaveValue("bluemeld");
  });

  it("lists no demo accounts when the server is not in demo mode, even on localhost", async () => {
    mockApi({ "GET /auth/config": { ...passwordOnly, multi_org: true }, "GET /me": signedOut });
    render(<Login />);

    await screen.findByLabelText("Organization"); // the sign-in options have loaded

    expect(location.hostname).toBe("localhost");
    expect(screen.queryByText(/Demo accounts/)).not.toBeInTheDocument();
  });
});

describe("sign-in page: the area picker", () => {
  it("shows the picker, with the organization's name, after signing in with several areas", async () => {
    mockApi({ "GET /auth/config": passwordOnly, "GET /me": signedOut, "POST /auth/login": twoAreas });
    render(<Login />);

    await signIn();

    expect(await screen.findByText(`Welcome, ${twoAreas.user.name}`)).toBeInTheDocument();
    expect(screen.getByText(twoAreas.org.name)).toBeInTheDocument();
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/app/", "/intel/"]);
    expect(go).not.toHaveBeenCalled();
  });

  it.each([
    [demoOrg.labels.workspaces, "Work your boards", "/app/"],
    [demoOrg.labels.intel_cell, "Vet, enrich, forward", "/intel/"],
    [demoOrg.labels.management, "Read, decide, replay", "/management/"],
    [demoOrg.labels.gold, "Assistance and tasks", "/gold/"],
    ["Admin", "Users, pipeline, integrations", "/admin/"],
  ])("links to %s (%s) at %s, in the organization's words", async (name, what, href) => {
    await renderPicker(makeMe({ apps: ["investigator", "intel", "management", "gold", "admin"], org: demoOrg }));

    const link = screen.getByRole("link", { name: new RegExp(`^${name}`) });

    expect(link).toHaveAttribute("href", href);
    expect(within(link).getByText(what)).toBeInTheDocument();
  });

  it.each([
    ["Workspaces", "/app/"],
    ["Intel cell", "/intel/"],
    ["Management", "/management/"],
    ["Gold team", "/gold/"],
  ])("falls back to %s when the organization's label is blank", async (name, href) => {
    await renderPicker(
      makeMe({ apps: ["investigator", "intel", "management", "gold"], org: { ...demoOrg, labels: blankLabels } }),
    );

    expect(screen.getByRole("link", { name: new RegExp(`^${name}`) })).toHaveAttribute("href", href);
  });

  it("names the organization's teams when a user has no areas", async () => {
    await renderPicker(makeMe({ apps: [], workspaces: [], org: demoOrg }));

    expect(screen.getByRole("status")).toHaveTextContent(
      `Ask an administrator to add you to a ${demoOrg.labels.workspace.toLowerCase()} or to give you a role.`,
    );
  });

  it("says 'workspace' to a user with no areas when the organization has no label for it", async () => {
    await renderPicker(makeMe({ apps: [], workspaces: [], org: { ...demoOrg, labels: blankLabels } }));

    expect(screen.getByRole("status")).toHaveTextContent("add you to a workspace or to give you a role");
  });

  it("returns to the form with an empty password even when signing out fails", async () => {
    const user = userEvent.setup({ delay: null });
    const api = mockApi({
      "GET /auth/config": passwordOnly,
      "GET /me": signedOut,
      "POST /auth/login": twoAreas,
      "POST /auth/logout": reply(500, { detail: "Internal Server Error" }),
    });
    render(<Login />);
    await signIn();
    await screen.findByText(`Welcome, ${twoAreas.user.name}`);

    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(api.called("POST /auth/logout")).toHaveLength(1);
  });
});
