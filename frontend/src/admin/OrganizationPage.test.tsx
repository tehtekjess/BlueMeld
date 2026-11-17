import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply, type ApiCall } from "../test/render";
import { OrganizationPage } from "./OrganizationPage";
import orgFixture from "../test/fixtures/api/admin-organization.json";
import meAdmin from "../test/fixtures/api/me-admin.json";
import type { Me } from "@shared/types";
import type { AdminOrg } from "./data";
import { EXERCISE_LABELS } from "./organization/hints";
import { bodyOf, control, findToast } from "./adminTestKit";

const me = meAdmin as unknown as Me;
const org = orgFixture as unknown as AdminOrg;

/** The PUT /admin/organization body, as far as these tests read it. */
interface SavedOrg {
  name: string;
  labels: Record<string, string>;
  retention_days?: number;
  clear_retention?: boolean;
  settings: {
    replay_cluster_window_s: number | null;
    ioc_mode: string;
    network_model: string;
    management_view: string;
    internal_domains: string[];
    coach_model_per_hour?: number | null;
    coach_model_per_day?: number | null;
    models?: Record<string, string>;
    coach_show_reasons?: boolean;
  };
  [k: string]: unknown;
}

/** The organization page over `saved`, answering a save with the settings as sent. */
function renderOrg(saved: AdminOrg = org) {
  const api = mockApi({ "GET /admin/organization": saved, "PUT /admin/organization": saved });
  renderPage(<OrganizationPage />, { me });
  return api;
}

/** Click Save and return the PUT body. */
async function save(api: ReturnType<typeof mockApi>) {
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.called("PUT /admin/organization")).toHaveLength(1));
  return bodyOf(api.called("PUT /admin/organization")[0]) as SavedOrg;
}

/** Replace the text in the field labelled `label`. */
async function retype(label: string, text: string) {
  const input = await waitFor(() => control(label));
  await userEvent.clear(input);
  if (text) await userEvent.type(input, text, { delay: null });
}

describe("Admin Organization page", () => {
  it("keeps Local accounts on when SSO is not configured (regression: turning it off locked everyone out)", async () => {
    mockApi({ "GET /admin/organization": { ...org, oidc_configured: false, local_accounts: true } });
    renderPage(<OrganizationPage />, { me });
    const toggle = await screen.findByRole("checkbox", { name: /Local accounts/ });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    expect(
      screen.getByText(/SSO \(OIDC\) is not configured on this server, so local accounts must stay on/),
    ).toBeInTheDocument();
    expect(screen.getByTestId("oidc-status")).toHaveTextContent("SSO (OIDC) is not configured on this server");
  });

  it("lets the admin require SSO when it is configured, with a warning before saving", async () => {
    const api = mockApi({
      "GET /admin/organization": { ...org, oidc_configured: true, local_accounts: true },
      "PUT /admin/organization": (call: ApiCall) => ({
        ...org,
        oidc_configured: true,
        local_accounts: (call.body as { local_accounts: boolean }).local_accounts,
      }),
    });
    renderPage(<OrganizationPage />, { me });
    const toggle = await screen.findByRole("checkbox", { name: /Local accounts/ });
    expect(toggle).toBeEnabled();
    expect(screen.getByTestId("oidc-status")).toHaveTextContent("SSO (OIDC) is configured on this server.");
    await userEvent.click(toggle);
    expect(screen.getByText(/Everyone, including you, will have to sign in with SSO/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called("PUT /admin/organization")).toHaveLength(1));
    const body = api.called("PUT /admin/organization")[0]?.body as { local_accounts: boolean } | undefined;
    expect(body?.local_accounts).toBe(false);
  });

  it("shows the server's refusal when local accounts can't be turned off", async () => {
    mockApi({
      "GET /admin/organization": { ...org, oidc_configured: true, local_accounts: true },
      "PUT /admin/organization": reply(422, {
        detail:
          "Local accounts can't be turned off: SSO (OIDC) is not configured on this server, so nobody could sign in, including you",
      }),
    });
    renderPage(<OrganizationPage />, { me });
    await userEvent.click(await screen.findByRole("checkbox", { name: /Local accounts/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await findToast(/nobody could sign in, including you/)).toBeInTheDocument();
  });

  it("says the coach is paused with the organization's label for the Intel cell", async () => {
    mockApi({
      "GET /admin/organization": { ...org, coach_paused: true, labels: { ...org.labels, intel_cell: "CTIA cell" } },
    });
    renderPage(<OrganizationPage />, { me });
    expect(await screen.findByText("The CTIA cell has paused the coach.")).toBeInTheDocument();
    expect(screen.queryByText("The Intel cell has paused the coach.")).not.toBeInTheDocument();
  });

  it("shows a load error instead of an endless spinner", async () => {
    mockApi({ "GET /admin/organization": reply(500, { detail: "Database unavailable" }) });
    renderPage(<OrganizationPage />, { me });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the organization settings");
    expect(screen.getByTestId("load-error")).toHaveTextContent("Database unavailable");
  });

  it("shows a spinner while the settings load", async () => {
    renderOrg();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Organization" })).toBeInTheDocument();
  });

  it("loads the settings again from the load error's Try again", async () => {
    let calls = 0;
    mockApi({
      "GET /admin/organization": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : org),
    });
    renderPage(<OrganizationPage />, { me });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByDisplayValue(org.name)).toBeInTheDocument();
  });
});

describe("Admin Organization saving", () => {
  it("disables Save until something changes, and Discard changes restores the saved settings", async () => {
    renderOrg();
    await retype("Organization name", "Renamed org");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(control("Organization name")).toHaveValue(org.name);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
  });

  it("saves the trimmed name, reloads the settings and says so", async () => {
    const api = renderOrg();
    await retype("Organization name", "  Northwind exercise  ");
    const body = await save(api);
    expect(body.name).toBe("Northwind exercise");
    expect(await findToast("Organization settings saved")).toBeInTheDocument();
    expect(api.called("GET /admin/organization").length).toBeGreaterThan(1);
  });

  it("reloads the signed-in user after saving, so the shell's labels change at once", async () => {
    const refresh = vi.fn(() => Promise.resolve());
    const api = mockApi({ "GET /admin/organization": org, "PUT /admin/organization": org });
    renderPage(<OrganizationPage />, { me, refresh });
    await retype("Organization name", "Northwind exercise");

    await save(api);

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("keeps the saved name when the name is cleared", async () => {
    const api = renderOrg();
    await retype("Organization name", "");
    expect((await save(api)).name).toBe(org.name);
  });

  it("sends the coach mode, its lock, the model policy and PII redaction", async () => {
    const api = renderOrg();
    await waitFor(() => control("Coach mode"));
    await userEvent.selectOptions(control("Coach mode"), "guided");
    await userEvent.click(screen.getByRole("checkbox", { name: /Lock the coach mode/ }));
    await userEvent.selectOptions(control("Model policy"), "cloud");
    await userEvent.click(screen.getByRole("checkbox", { name: /PII redaction/ }));
    expect(screen.getByText("Up to three candidate techniques; no query syntax")).toBeInTheDocument();
    expect(await save(api)).toMatchObject({
      coach_mode: "guided",
      coach_mode_locked: !org.coach_mode_locked,
      model_policy: "cloud",
      pii_redaction: !org.pii_redaction,
    });
  });

  it("shows the coach's model allowance per person, the defaults as placeholders when none is saved, and saves what is typed", async () => {
    const api = renderOrg();
    expect(await waitFor(() => control("Per hour"))).toHaveValue("");
    expect(control("Per hour")).toHaveAttribute("placeholder", "Default (10)");
    expect(control("Per day")).toHaveAttribute("placeholder", "Default (50)");
    expect(screen.getByText(/0 means no limit/)).toBeInTheDocument();
    await retype("Per hour", "0");
    await retype("Per day", "25");

    expect((await save(api)).settings).toMatchObject({ coach_model_per_hour: 0, coach_model_per_day: 25 });
  });

  it("leaves a limit nobody set at the default when something else is saved", async () => {
    const api = renderOrg();
    await userEvent.click(await screen.findByRole("checkbox", { name: /Show why the question bank asked/ }));

    expect((await save(api)).settings).toMatchObject({ coach_model_per_hour: null, coach_model_per_day: null });
  });

  it("puts a limit back to the default when its box is emptied", async () => {
    const api = renderOrg({ ...org, settings: { ...org.settings, coach_model_per_hour: 3, coach_model_per_day: 0 } });
    await waitFor(() => control("Per hour"));
    await retype("Per hour", "");

    expect((await save(api)).settings).toMatchObject({ coach_model_per_hour: null, coach_model_per_day: 0 });
  });

  it("lets the admin show the team why the question bank asked, off until turned on", async () => {
    const api = renderOrg();
    const toggle = await screen.findByRole("checkbox", { name: /Show why the question bank asked/ });

    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect((await save(api)).settings).toMatchObject({ coach_show_reasons: true });
  });

  it("shows the allowance the organization saved", async () => {
    renderOrg({ ...org, settings: { ...org.settings, coach_model_per_hour: 3, coach_model_per_day: 0 } });

    expect(await waitFor(() => control("Per hour"))).toHaveValue("3");
    expect(control("Per day")).toHaveValue("0");
  });

  it.each([
    ["Per hour", "-1"],
    ["Per hour", "1001"],
    ["Per day", "lots"],
  ])("refuses to save %s as %j", async (label, typed) => {
    const api = renderOrg();
    await retype(label, typed);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await findToast(/model answers per (hour|day) must be a whole number from 0 \(no limit\)/)).toBeVisible();
    expect(api.called("PUT /admin/organization")).toHaveLength(0);
  });

  it("offers each task its default model or a listed one, and saves only the tasks given a model", async () => {
    const api = renderOrg({ ...org, settings: { ...org.settings, models: { rewrite: "claude-opus-5-5" } } });
    const training = await waitFor(() => control("Coach, training mode"));

    expect([...(training as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      "Default (Claude Haiku 5.5)",
      ...(org.options.models ?? []).map((m) => m.label),
    ]);
    expect(control("Plain-language rewrite")).toHaveValue("claude-opus-5-5");
    await userEvent.selectOptions(training, "claude-sonnet-5-5");
    await userEvent.selectOptions(control("Plain-language rewrite"), "");

    expect((await save(api)).settings.models).toEqual({ coach_training: "claude-sonnet-5-5" });
  });

  it("drops a saved model choice the server no longer offers (regression: every save was refused with 422)", async () => {
    const models = {
      rewrite: "claude-opus-5-5",
      coach_training: "claude-retired-1",
      retired_task: "claude-sonnet-5-5",
    };
    const api = renderOrg({ ...org, settings: { ...org.settings, models } });
    const training = await waitFor(() => control("Coach, training mode"));

    expect(training).toHaveValue("");
    await userEvent.click(screen.getByRole("checkbox", { name: /Allow standalone HTML replays/ }));

    expect((await save(api)).settings.models).toEqual({ rewrite: "claude-opus-5-5" });
  });

  it("names the model policies in plain words", async () => {
    renderOrg();
    const select = await waitFor(() => control("Model policy"));
    expect([...(select as HTMLSelectElement).options].map((o) => o.text)).toEqual([
      "Cloud",
      "Local only",
      "Off (no AI)",
    ]);
  });

  it("sends the standalone-replay export switch", async () => {
    const api = renderOrg();
    await userEvent.click(await screen.findByRole("checkbox", { name: /Allow standalone HTML replays/ }));
    expect((await save(api)).allow_restricted_html_export).toBe(!org.allow_restricted_html_export);
  });
});

describe("Admin Organization investigation boards", () => {
  it("shows the what's-next strip switch in its own panel, and sends it turned off", async () => {
    const api = renderOrg({ ...org, next_steps_strip: true });
    const panel = (await screen.findByRole("heading", { name: "Investigation boards" })).closest("section");
    const strip = within(panel!).getByRole("checkbox", { name: /Show the what's-next strip/ });
    expect(strip).toBeChecked();

    await userEvent.click(strip);

    expect((await save(api)).next_steps_strip).toBe(false);
  });

  it("sends the strip turned back on", async () => {
    const api = renderOrg({ ...org, next_steps_strip: false });

    await userEvent.click(await screen.findByRole("checkbox", { name: /Show the what's-next strip/ }));

    expect((await save(api)).next_steps_strip).toBe(true);
  });
});

describe("Admin Organization retention", () => {
  it.each(["0", "-1", "1.5", "ten"])("refuses a retention of %s days, without saving", async (days) => {
    const api = renderOrg();
    await retype("Retention (days)", days);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await findToast("Retention must be a whole number of days")).toBeInTheDocument();
    expect(api.called("PUT /admin/organization")).toHaveLength(0);
  });

  it.each([
    ["1", 1],
    ["3650", 3650],
  ])("saves a retention of %s days", async (typed, days) => {
    const api = renderOrg();
    await retype("Retention (days)", typed);
    const body = await save(api);
    expect(body.retention_days).toBe(days);
    expect(body).not.toHaveProperty("clear_retention");
  });

  it("clears a saved retention when the field is emptied", async () => {
    const api = renderOrg({ ...org, retention_days: 90 });
    expect(await screen.findByDisplayValue("90")).toBeInTheDocument();
    await retype("Retention (days)", "");
    const body = await save(api);
    expect(body.clear_retention).toBe(true);
    expect(body).not.toHaveProperty("retention_days");
  });

  it("warns that retention deletes closed investigations, unless legal hold is on", async () => {
    const api = renderOrg();
    await retype("Retention (days)", "30");
    expect(
      screen.getByText(/permanently deletes closed investigations and their evidence after 30 days/),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("checkbox", { name: /Legal hold/ }));
    expect(screen.getByText(/Legal hold is on: nothing is deleted by retention/)).toBeInTheDocument();
    expect(screen.queryByText(/permanently deletes closed investigations/)).not.toBeInTheDocument();
    expect((await save(api)).legal_hold).toBe(true);
  });
});

describe("Admin Organization replay cluster window", () => {
  it.each(["abc", "1.5", "-5"])("refuses a cluster window of %s", async (seconds) => {
    const api = renderOrg();
    await retype("Replay cluster window (seconds)", seconds);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await findToast("Cluster window must be a whole number of seconds")).toBeInTheDocument();
    expect(api.called("PUT /admin/organization")).toHaveLength(0);
  });

  it("saves a cluster window of 0 seconds", async () => {
    const api = renderOrg();
    await retype("Replay cluster window (seconds)", "0");
    expect((await save(api)).settings.replay_cluster_window_s).toBe(0);
  });

  it("sends null to go back to the default window", async () => {
    const api = renderOrg({ ...org, settings: { ...org.settings, replay_cluster_window_s: 300 } });
    expect(await screen.findByDisplayValue("300")).toBeInTheDocument();
    await retype("Replay cluster window (seconds)", "");
    expect((await save(api)).settings.replay_cluster_window_s).toBeNull();
  });
});

describe("Admin Organization indicators and network", () => {
  it("explains the IOC modes with the organization's name for the review cell, and saves the choice", async () => {
    const api = renderOrg();
    const confirms = await screen.findByRole("radio", { name: /The review cell confirms indicators/ });
    expect(confirms).toBeChecked();
    expect(confirms).toHaveAccessibleName(new RegExp(`only once the ${org.labels.intel_cell} confirms it`));
    await userEvent.click(screen.getByRole("radio", { name: /Analysts' flags count at once/ }));
    expect((await save(api)).settings.ioc_mode).toBe("review_cell");
  });

  it("starts from the defaults when the organization has no IOC mode or network model saved", async () => {
    renderOrg({ ...org, settings: {} });
    expect(await screen.findByRole("radio", { name: /The review cell confirms indicators/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Separate enclaves/ })).toBeChecked();
  });

  it("shows a choice the page has no words for by its key", async () => {
    const options = { ...orgFixture.options, ioc_modes: [...orgFixture.options.ioc_modes, "lead_decides"] };
    renderOrg({ ...orgFixture, options } as unknown as AdminOrg);
    expect(await screen.findByRole("radio", { name: "lead_decides" })).not.toBeChecked();
  });

  it("warns that changing the network model changes what existing links mean, and saves it", async () => {
    const api = renderOrg();
    await userEvent.click(await screen.findByRole("radio", { name: /One shared network/ }));
    expect(screen.getByText(/This changes what existing links to the common operating picture mean/)).toBeVisible();
    expect((await save(api)).settings.network_model).toBe("shared_network");
  });

  it("lets Management read every board live, as an incident commander, and saves it", async () => {
    const api = renderOrg();
    expect(await screen.findByRole("radio", { name: /Reviewed work only/ })).toBeChecked();

    await userEvent.click(screen.getByRole("radio", { name: /Everything, live/ }));

    expect((await save(api)).settings.management_view).toBe("live");
  });

  it("shows the saved internal domains, and saves those typed as a list", async () => {
    const api = renderOrg({ ...org, settings: { ...org.settings, internal_domains: ["halcyon.test"] } });
    expect(await screen.findByLabelText("Internal DNS domains")).toHaveValue("halcyon.test");

    await retype("Internal DNS domains", "halcyon.test, corp.example.com  lab.example.org");

    expect((await save(api)).settings.internal_domains).toEqual([
      "halcyon.test",
      "corp.example.com",
      "lab.example.org",
    ]);
  });

  it("says how many internal domains the server takes, as the server says", async () => {
    renderOrg({ ...org, internal_domains_max: 7 });

    expect(await screen.findByText(/Separate them with commas; up to 7\./)).toBeInTheDocument();
  });

  it("saves no internal domains when the box is emptied", async () => {
    const api = renderOrg({ ...org, settings: { ...org.settings, internal_domains: ["halcyon.test"] } });

    await retype("Internal DNS domains", "");

    expect((await save(api)).settings.internal_domains).toEqual([]);
  });

  it("drops the network warning when the saved model is chosen again", async () => {
    renderOrg();
    await userEvent.click(await screen.findByRole("radio", { name: /One shared network/ }));
    await userEvent.click(screen.getByRole("radio", { name: /Separate enclaves/ }));
    expect(screen.queryByText(/This changes what existing links/)).not.toBeInTheDocument();
  });

  it("says 'Intel cell' in the hints when the organization has no name for it", async () => {
    renderOrg({ ...org, labels: { ...org.labels, intel_cell: "" }, coach_paused: true });
    expect(await screen.findByText("The Intel cell has paused the coach.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Analysts' flags count at once/ })).toHaveAccessibleName(
      /the Intel cell reviews the flags/,
    );
  });
});

describe("Admin Organization display labels", () => {
  it("shows each saved override, with the default as the placeholder", async () => {
    renderOrg();
    expect(await screen.findByRole("textbox", { name: "Display label for intel_cell" })).toHaveValue(
      org.labels_override.intel_cell,
    );
    expect(screen.getByRole("textbox", { name: "Display label for management" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Display label for management" })).toHaveAttribute(
      "placeholder",
      "Management",
    );
  });

  it("sends only real overrides: a label typed as its default is left out", async () => {
    const api = renderOrg();
    const intel = await screen.findByRole("textbox", { name: "Display label for intel_cell" });
    await userEvent.clear(intel);
    await userEvent.type(intel, "  CTIA cell ", { delay: null });
    await userEvent.type(screen.getByRole("textbox", { name: "Display label for management" }), "Management", {
      delay: null,
    });
    const { labels } = await save(api);
    expect(labels.intel_cell).toBe("CTIA cell");
    expect(labels).not.toHaveProperty("management");
  });

  it("renames investigations in the plural too (regression KD-39)", async () => {
    const api = renderOrg({ ...org, labels_override: {} });
    const plural = await screen.findByRole("textbox", { name: "Display label for investigations" });
    expect(plural).toHaveAttribute("placeholder", "Investigations");

    await userEvent.type(plural, "Cases", { delay: null });

    expect((await save(api)).labels).toEqual({ investigations: "Cases" });
  });

  it("fills in the exercise labels", async () => {
    const api = renderOrg({ ...org, labels_override: {} });
    await userEvent.click(await screen.findByRole("button", { name: "Exercise labels" }));
    expect(screen.getByRole("textbox", { name: "Display label for workspaces" })).toHaveValue("Blue teams");
    expect((await save(api)).labels).toEqual(EXERCISE_LABELS);
  });

  it("resets every label to its default", async () => {
    const api = renderOrg();
    await userEvent.click(await screen.findByRole("button", { name: "Reset to defaults" }));
    expect(screen.getByRole("textbox", { name: "Display label for intel_cell" })).toHaveValue("");
    expect((await save(api)).labels).toEqual({});
  });
});

describe("Admin Organization page: refreshes and saves", () => {
  it("regression: keeps a typed name when the settings reload with someone else's change", async () => {
    let saved: AdminOrg = org;
    mockApi({ "GET /admin/organization": () => saved });
    const { client } = renderPage(<OrganizationPage />, { me });
    await retype("Organization name", "Typed but not saved");

    saved = { ...org, coach_paused: true }; // the Intel console pauses the coach meanwhile
    await client.invalidateQueries({ queryKey: ["admin", "org"] }); // what a window-focus refetch does
    await screen.findByText(/has paused the coach/);

    expect(control("Organization name")).toHaveValue("Typed but not saved");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("regression: keeps what was typed while the settings were being saved", async () => {
    let saved: AdminOrg = org;
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const api = mockApi({
      "GET /admin/organization": () => saved,
      "PUT /admin/organization": async (call: ApiCall) => {
        await held;
        saved = { ...org, name: (call.body as SavedOrg).name };
        return saved;
      },
    });
    renderPage(<OrganizationPage />, { me });
    await retype("Organization name", "First name");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called("PUT /admin/organization")).toHaveLength(1));
    await retype("Retention (days)", "30");
    release();

    expect(await findToast("Organization settings saved")).toBeInTheDocument();
    expect(control("Organization name")).toHaveValue("First name");
    expect(control("Retention (days)")).toHaveValue("30");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
