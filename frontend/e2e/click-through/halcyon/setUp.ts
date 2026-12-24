// Halcyon Maritime, stood up on an empty server as ux-testing/01-apt-phishing/setup/ says: the organization and its
// settings, the teams and people from their CSV files, each team's environment, and the experienced hunters' advanced
// tools.
import { request, type APIRequestContext } from "@playwright/test";
import { readSetup } from "../evidence";

export const FOLDER = "01-apt-phishing";
export const PASSWORD = "Halcyon-Hunt-2026!";

const ADMIN = { name: "Sam Ortega", email: "admin@halcyon.test", password: PASSWORD };
/** They turn "Show advanced tools" on from their menu (setup/org.md); Mina, new, keeps the simpler view. */
const ADVANCED = ["raj@halcyon.test", "dana@halcyon.test", "aisha@halcyon.test", "tomas@halcyon.test"];

const SETTINGS = {
  coach_mode: "operational",
  coach_mode_locked: true,
  model_policy: "off",
  settings: { ioc_mode: "review_cell", network_model: "separate_enclaves", internal_domains: ["halcyon.test"] },
};

interface TeamSetup {
  lead: string;
  systems: string;
  subnets: readonly { cidr: string; name: string; notes: string }[];
}

const TEAMS: readonly TeamSetup[] = [
  {
    lead: "dana@halcyon.test",
    systems: "env-corp-it.csv",
    subnets: [
      { cidr: "172.22.10.0/24", name: "Corporate workstations", notes: "Finance, HR, general office endpoints" },
      { cidr: "172.22.20.0/24", name: "Corporate servers", notes: "DC, mail, file, proxy, virtualization" },
    ],
  },
  {
    lead: "tomas@halcyon.test",
    systems: "env-port-ops.csv",
    subnets: [
      { cidr: "172.22.30.0/24", name: "Port IT", notes: "Port DC, logistics file server, operator workstations" },
      { cidr: "172.22.40.0/24", name: "OT / ICS segment", notes: "Jump host, berth HMIs, crane PLCs, OT core switch" },
    ],
  },
];

interface SignedIn {
  csrf_token: string;
  workspaces: { id: string }[];
}

/** The API as one person: JSON or a file in, the CSRF token on it. */
class Api {
  private constructor(
    private readonly http: APIRequestContext,
    readonly me: SignedIn,
  ) {}

  static async from(baseURL: string, path: string, data: unknown): Promise<Api> {
    const http = await request.newContext({ baseURL });
    const r = await http.post(`/v1${path}`, { data });
    if (!r.ok()) throw new Error(`POST ${path}: ${r.status()} ${await r.text()}`);
    return new Api(http, (await r.json()) as SignedIn);
  }

  async send(
    method: "POST" | "PUT" | "PATCH",
    path: string,
    body: { data: unknown } | { file: string },
  ): Promise<void> {
    const headers = { "X-CSRF-Token": this.me.csrf_token };
    const options =
      "file" in body
        ? { multipart: { file: { name: body.file, mimeType: "text/csv", buffer: readSetup(FOLDER, body.file) } } }
        : body;
    const r = await this.http.fetch(`/v1${path}`, { method, headers, ...options });
    if (!r.ok()) throw new Error(`${method} ${path}: ${r.status()} ${await r.text()}`);
  }

  done(): Promise<void> {
    return this.http.dispose();
  }
}

export async function setUp(baseURL: string): Promise<void> {
  const organization = { name: "Halcyon Maritime", slug: "halcyon", purpose: "incidents" };
  const admin = await Api.from(baseURL, "/setup", { organization, admin: ADMIN });
  await admin.send("PUT", "/admin/organization", { data: SETTINGS });
  await admin.send("POST", "/admin/import/workspaces", { file: "teams.csv" });
  await admin.send("POST", "/admin/import/users", { file: "users.csv" });
  await admin.done();
  for (const team of TEAMS) {
    const lead = await Api.from(baseURL, "/auth/login", { email: team.lead, password: PASSWORD });
    const ws = lead.me.workspaces[0]?.id ?? "";
    await lead.send("POST", `/workspaces/${ws}/environment/systems/import`, { file: team.systems });
    for (const subnet of team.subnets)
      await lead.send("POST", `/workspaces/${ws}/environment/subnets`, { data: { ...subnet, band: "blue" } });
    await lead.done();
  }
  for (const email of ADVANCED) {
    const hunter = await Api.from(baseURL, "/auth/login", { email, password: PASSWORD });
    await hunter.send("PATCH", "/me", { data: { show_advanced_tools: true } });
    await hunter.done();
  }
}
