// The admin user dialog's profile picture (SPEC Part 13, 4.26): shown while the person has one, with Remove
// picture for one that shouldn't be shown.
import { useState, type ReactElement } from "react";
import { Trash2 } from "lucide-react";
import { api } from "@shared/api";
import { useMe, useRefreshMe } from "@shared/auth";
import { toast, toastError } from "@shared/toast";
import { Avatar } from "@shared/ui/Avatar";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import type { AdminUser } from "../data";

/** The picture's size in the dialog, in pixels. */
const PICTURE_SIZE = 40;

/** Nothing while the person has no picture. Removing it is at once, apart from the dialog's Save. */
export function PictureField({ user }: { user: AdminUser }): ReactElement | null {
  const me = useMe();
  const refreshMe = useRefreshMe();
  const [busy, setBusy] = useState(false);
  if (!me.pictures[user.id]) return null;

  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.del(`/admin/users/${user.id}/picture`);
      await refreshMe(); // the versions of the pictures come with the signed-in user
      toast("Picture removed");
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Field label="Profile picture">
      <div className="row">
        <Avatar id={user.id} name={user.display_name} size={PICTURE_SIZE} />
        <Button size="sm" icon={<Trash2 size={14} />} busy={busy} onClick={() => void remove()}>
          Remove picture
        </Button>
      </div>
    </Field>
  );
}
