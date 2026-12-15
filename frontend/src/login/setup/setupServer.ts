// What the first-run setup asks of the server (SPEC 7, "First-run setup"): `GET /v1/setup` says whether the setup is
// open and until when, and `POST /v1/setup` makes the organization and its first admin and signs the admin in. Each
// refusal throws an `ApiError` whose detail is a sentence for the person: 422 for a refused field, 403 once the
// setup's window has passed, and 409 or 404 once BlueMeld is set up.
import { api } from "@shared/api";
import type { Me } from "@shared/types";
import type { Purpose } from "./setupForm";

/** Whether the setup is open and until when (null once it has closed), and how long each start keeps it open. */
export interface SetupState {
  open: boolean;
  closes_at: string | null;
  window_minutes: number;
  password_min_chars: number;
}

/** What Create sends: the organization, and its first admin. */
export interface SetupRequest {
  organization: { name: string; slug: string; purpose: Purpose };
  admin: { name: string; email: string; password: string };
}

/** Whether the setup is open, and until when. */
export async function setupState(): Promise<SetupState> {
  return api.get<SetupState>("/setup");
}

/** Make the organization and its admin, which ends the setup, and sign the admin in; the answer is the admin, as a
 * sign-in's is. */
export async function setUp(request: SetupRequest): Promise<Me> {
  return api.post<Me>("/setup", request);
}

/** Where the admin goes once the organization is made: the Admin app's start. */
export const AFTER_SETUP_PATH = "/admin/";

/** What opens a closed setup again: a restart of BlueMeld, run where its docker-compose.yml is. */
export const RESTART_COMMAND = "docker compose restart app";
