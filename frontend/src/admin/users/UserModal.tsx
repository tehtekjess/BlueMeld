import { useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api } from "@shared/api";
import { useMe, useRefreshMe } from "@shared/auth";
import { PASSWORD_MIN_CHARS, passwordRule } from "@shared/passwords";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Modal } from "@shared/ui/Modal";
import type { QueryLike } from "@shared/ui/QueryState";
import { toast, toastError } from "@shared/toast";
import { keys, TLP_LEVELS, useOrg, type AdminUser, type AdminWorkspace } from "../data";
import { Toggle } from "../common/Toggle";
import { PictureField } from "./PictureField";
import { RoleEditor } from "./RoleEditor";
import { initialUserForm, passwordHint, userBody, userFormProblem, type UserForm } from "./userForm";

interface UserModalProps {
  /** The user to edit, or null to create one. */
  user: AdminUser | null;
  /** The workspaces a role can be granted in. */
  workspaces: QueryLike<AdminWorkspace[]>;
  onClose: () => void;
}

/** Creates or edits a user: name, email, password, clearance, executor groups and roles. */
export function UserModal({ user, workspaces, onClose }: UserModalProps): ReactElement {
  const me = useMe();
  const refreshMe = useRefreshMe();
  const qc = useQueryClient();
  const [form, setForm] = useState<UserForm>(() => initialUserForm(user));
  const [busy, setBusy] = useState(false);
  const isSelf = user?.id === me.user.id;
  const set = <K extends keyof UserForm>(k: K, v: UserForm[K]): void => setForm({ ...form, [k]: v });

  const save = async (): Promise<void> => {
    const problem = userFormProblem(form, isSelf);
    if (problem) {
      toast(problem, { error: true });
      return;
    }
    const body = userBody(form, !!user);
    setBusy(true);
    try {
      if (user) await api.patch(`/admin/users/${user.id}`, body);
      else await api.post("/admin/users", body);
      await qc.invalidateQueries({ queryKey: keys.users });
      void qc.invalidateQueries({ queryKey: keys.workspaces });
      if (isSelf) await refreshMe(); // their roles decide the areas the switcher offers
      toast(user ? "User updated" : "User created");
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={user ? `Edit ${user.display_name}` : "New user"}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save} icon={user ? undefined : <Plus size={15} />}>
            {user ? "Save" : "Create user"}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <div className="form-row">
          <Field label="Display name">
            <input className="input" value={form.name} onChange={(e) => set("name", e.target.value)} autoFocus />
          </Field>
          <Field label="Email">
            <input className="input" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
          </Field>
        </div>
        <div className="form-row">
          <PasswordField
            user={user}
            isSelf={isSelf}
            value={form.password}
            onChange={(password) => set("password", password)}
          />
          <ClearanceField value={form.tlp} onChange={(tlp) => set("tlp", tlp)} />
          <Field label="Executor groups" hint="Comma-separated, e.g. gold, netops. Routes approved action tasks.">
            <input
              className="input"
              value={form.groups}
              onChange={(e) => set("groups", e.target.value)}
              placeholder="gold"
            />
          </Field>
        </div>
        <RoleEditor
          orgRoles={form.orgRoles}
          onOrgRoles={(roles) => set("orgRoles", roles)}
          wsRoles={form.wsRoles}
          onWsRoles={(roles) => set("wsRoles", roles)}
          workspaces={workspaces}
          isSelf={isSelf}
        />
        {user && (
          <Toggle
            checked={form.active}
            onChange={(v) => set("active", v)}
            disabled={isSelf}
            label="Active"
            hint={
              isSelf
                ? "You cannot deactivate yourself"
                : "Inactive users are signed out at once and cannot sign in; their history stays."
            }
          />
        )}
        {user && <PictureField user={user} />}
      </div>
    </Modal>
  );
}

interface PasswordFieldProps {
  user: AdminUser | null;
  /** The admin is editing themselves. */
  isSelf: boolean;
  value: string;
  onChange: (password: string) => void;
}

/** The password (a new user's, or a reset), with the rule a new password must meet beside it. */
function PasswordField({ user, isSelf, value, onChange }: PasswordFieldProps): ReactElement {
  const { data: org } = useOrg();
  const rule = passwordRule(org?.options.password_min_chars ?? PASSWORD_MIN_CHARS);
  return (
    <Field
      label={user ? "Reset password" : "Password"}
      hint={
        <>
          <span>{rule}</span> <span>{passwordHint(user, isSelf)}</span>
        </>
      }
    >
      <input
        className="input"
        type="password"
        autoComplete="new-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

function ClearanceField({ value, onChange }: { value: string; onChange: (tlp: string) => void }): ReactElement {
  const { data: org } = useOrg();
  return (
    <Field label="TLP clearance" hint="Management sees only versions at or below this marking">
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {(org?.options.tlp ?? TLP_LEVELS).map((t) => (
          <option key={t} value={t}>
            TLP:{t}
          </option>
        ))}
      </select>
    </Field>
  );
}
