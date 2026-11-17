// The user menu's Profile picture dialog (SPEC Part 7, 4.26): the person chooses their picture, or removes it.
import { useState, type ReactElement } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { api, errorText } from "./api";
import { useMe, useRefreshMe } from "./auth";
import { toast } from "./toast";
import { Avatar } from "./ui/Avatar";
import { Button } from "./ui/Button";
import { FileButton } from "./ui/FileButton";
import { Modal } from "./ui/Modal";

/** The picture's size in the dialog, in pixels. */
const PREVIEW_SIZE = 96;
/** The images the picker offers: those the server takes. */
const ACCEPTED = "image/png,image/jpeg,image/webp,image/gif";
const PICTURE_PATH = "/me/picture";
export const PICTURE_HINT =
  "Shown instead of your initials wherever your name appears. A PNG, JPEG, WebP or GIF image of up to 5 MB, cropped to a square.";

type Busy = "upload" | "remove";

export function ProfilePictureDialog({ onClose }: { onClose: () => void }): ReactElement {
  const me = useMe();
  const refreshMe = useRefreshMe();
  const [busy, setBusy] = useState<Busy | null>(null);
  // why the last upload or removal failed; the picture stays as it was
  const [error, setError] = useState<string | null>(null);
  const hasPicture = Boolean(me.pictures[me.user.id]);

  async function change(kind: Busy, send: () => Promise<unknown>, done: string): Promise<void> {
    setBusy(kind);
    setError(null);
    try {
      await send();
      await refreshMe();
      toast(done);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal title="Profile picture" onClose={onClose}>
      <div className="picture-dialog">
        <Avatar id={me.user.id} name={me.user.name} size={PREVIEW_SIZE} />
        <p className="small muted">{PICTURE_HINT}</p>
        <div className="row-wrap">
          <FileButton
            accept={ACCEPTED}
            label={busy === "upload" ? "Uploading…" : "Choose a picture…"}
            icon={<ImagePlus size={15} />}
            busy={busy === "upload"}
            disabled={busy !== null}
            onFile={(file) =>
              void change("upload", () => api.upload(PICTURE_PATH, { file }), "Profile picture updated")
            }
          />
          {hasPicture && (
            <Button
              icon={<Trash2 size={15} />}
              busy={busy === "remove"}
              disabled={busy !== null}
              onClick={() => void change("remove", () => api.del(PICTURE_PATH), "Profile picture removed")}
            >
              Remove picture
            </Button>
          )}
        </div>
        {error && (
          <div className="callout callout-danger small" role="alert">
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
