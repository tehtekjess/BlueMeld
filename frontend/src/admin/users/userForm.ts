// The user dialog's form: its starting values, its checks, and the body it sends.
import type { AdminUser } from "../data";

/** The organization-wide roles; workspace roles (investigator, lead) are set per workspace. */
export const ORG_ROLES = ["intel", "intel_lead", "management", "gold", "admin"];

export interface UserForm {
  name: string;
  email: string;
  /** A new password, or "" to keep the current one (or for an SSO-only account). */
  password: string;
  tlp: string;
  /** Executor groups as typed: separated by commas or semicolons. */
  groups: string;
  active: boolean;
  orgRoles: Set<string>;
  /** The role in each workspace by id; "" for no access. */
  wsRoles: Record<string, string>;
}

/** The form for `user`, or a blank one (AMBER clearance, active) for a new user. */
export function initialUserForm(user: AdminUser | null): UserForm {
  if (!user)
    return {
      name: "",
      email: "",
      password: "",
      tlp: "AMBER",
      groups: "",
      active: true,
      orgRoles: new Set(),
      wsRoles: {},
    };
  return {
    name: user.display_name,
    email: user.email,
    password: "",
    tlp: user.tlp_clearance,
    groups: user.executor_groups.join(", "),
    active: user.active,
    orgRoles: new Set(user.roles.filter((r) => !r.workspace_id).map((r) => r.role)),
    wsRoles: workspaceRoles(user),
  };
}

/** One role per workspace; a lead role wins over investigator when the user has both. */
function workspaceRoles(user: AdminUser): Record<string, string> {
  const m: Record<string, string> = {};
  for (const r of user.roles)
    if (r.workspace_id) m[r.workspace_id] = r.role === "lead" || m[r.workspace_id] === "lead" ? "lead" : r.role;
  return m;
}

/** Why the form can't be saved, as a sentence for a toast, or null when it can. */
export function userFormProblem(form: UserForm, isSelf: boolean): string | null {
  if (!form.name.trim() || !form.email.trim()) return "Name and email are required";
  if (isSelf && !form.orgRoles.has("admin")) return "You cannot remove your own admin role";
  return null;
}

/** The POST/PATCH body. A blank password is left out, and `active` is sent only for an existing user. */
export function userBody(form: UserForm, isExisting: boolean): Record<string, unknown> {
  const roles = [
    ...[...form.orgRoles].map((role) => ({ role })),
    ...Object.entries(form.wsRoles)
      .filter(([, r]) => r)
      .map(([workspace_id, role]) => ({ role, workspace_id })),
  ];
  const body: Record<string, unknown> = {
    display_name: form.name.trim(),
    email: form.email.trim(),
    tlp_clearance: form.tlp,
    executor_groups: form.groups
      .split(/[,;]/)
      .map((g) => g.trim())
      .filter(Boolean),
    roles,
  };
  if (form.password) body.password = form.password;
  if (isExisting) body.active = form.active;
  return body;
}

/** A new password's least length, for when the organization's options haven't loaded (the server's
 * `options.password_min_chars`, which it enforces). */
export const PASSWORD_MIN_CHARS = 12;

/** The rule a new password must meet, shown next to the password field. */
export function passwordRule(minChars: number): string {
  return `At least ${minChars} characters, and not a common password.`;
}

/** The hint under the password field. A new password signs the person out everywhere (the admin
 * changing their own, everywhere but here). */
export function passwordHint(user: AdminUser | null, isSelf = false): string {
  if (!user) return "Leave blank for SSO-only accounts";
  if (user.sso) return "Signs in with SSO; a password is optional";
  const where = isSelf ? "you out everywhere else" : "them out everywhere";
  return `Leave blank to keep the current password. A new one signs ${where}.`;
}
