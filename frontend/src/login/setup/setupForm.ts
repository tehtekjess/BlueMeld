// The first-run setup's form rules (docs/first_run_setup_plan.md, part A): the slug suggested from the organization's
// name, the first admin's password rules, and when the page warns about plain HTTP.
import { PASSWORD_MIN_CHARS } from "@shared/passwords";

/** The longest slug the server stores (MAX_SLUG_CHARS in backend/bluemeld/admin/access.py). */
export const SLUG_MAX_CHARS = 80;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** What the organization is for: real incidents (the standard words and the operational coach) or an exercise. */
export type Purpose = "incidents" | "exercise";

/** The slug suggested for a name, as the server would make it: lower-case letters and digits joined by hyphens. */
export function suggestSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_CHARS)
    .replace(/-+$/, "");
}

/** Why the slug can't be used, as a sentence, or null when it can. */
export function slugProblem(slug: string): string | null {
  if (!slug) return "Give the organization a short name.";
  if (slug.length > SLUG_MAX_CHARS) return `A short name has at most ${SLUG_MAX_CHARS} characters.`;
  if (!SLUG.test(slug))
    return `A short name uses only lower-case letters and digits, joined by single hyphens, like ${suggestSlug(slug) || "halcyon-health"}.`;
  return null;
}

/** The first admin's password and its confirmation, as typed. */
export interface PasswordPair {
  password: string;
  confirm: string;
}

/** What is wrong with the password, or with its confirmation, as a sentence under the box it is about; nothing
 * when both are right. The server also refuses common passwords, and says so when it does. */
export function passwordProblems(
  { password, confirm }: PasswordPair,
  minChars = PASSWORD_MIN_CHARS,
): { password?: string; confirm?: string } {
  if (password.length < minChars)
    return {
      password: `The password is too short: use at least ${minChars} characters. A phrase of a few words is easy to remember.`,
    };
  if (password !== confirm)
    return { confirm: "The two passwords are different. Type the same password in both boxes." };
  return {};
}

/** The address the page was opened at, as far as the warning needs it. */
export interface PageAddress {
  protocol: string;
  hostname: string;
}

const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Whether the page came over plain HTTP from another machine, so a password typed here would cross the network
 * unencrypted. */
export function plainHttpFromAfar({ protocol, hostname }: PageAddress): boolean {
  return protocol === "http:" && !LOCAL_HOSTS.has(hostname) && !hostname.endsWith(".localhost");
}
