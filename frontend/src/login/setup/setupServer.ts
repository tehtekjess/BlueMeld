// What the first-run setup asks of the server (SPEC 7, "First-run setup"): `POST /v1/setup/code` checks the code
// when step 1's Next is pressed, and `POST /v1/setup` makes the organization and its first admin and signs the
// admin in. Each refusal throws an `ApiError` whose detail is a sentence for the person: 422 for a wrong or expired
// code or a refused field, 429 after too many wrong codes, and 409 or 404 once BlueMeld is set up.
import { api } from "@shared/api";
import type { Me } from "@shared/types";
import type { Purpose } from "./setupForm";

/** What Create sends: the code, the organization, and its first admin. */
export interface SetupRequest {
  code: string;
  organization: { name: string; slug: string; purpose: Purpose };
  admin: { name: string; email: string; password: string };
}

/** Check the code before the person fills in the rest; it stays usable. */
export async function checkSetupCode(code: string): Promise<void> {
  await api.post("/setup/code", { code });
}

/** Make the organization and its admin, use the code up, and sign the admin in; the answer is the admin, as a
 * sign-in's is. */
export async function setUp(request: SetupRequest): Promise<Me> {
  return api.post<Me>("/setup", request);
}

/** Where the admin goes once the organization is made: the Admin app's start. */
export const AFTER_SETUP_PATH = "/admin/";
