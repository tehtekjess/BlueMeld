import { useState, type ReactElement } from "react";
import { avatarColor, initials } from "../format";
import { usePictureUrl } from "../pictures";

/** Initials are this fraction of the avatar's size. */
const AVATAR_FONT_RATIO = 0.4;

/** A person's profile picture, `size` pixels round; their initials on a colour of their own when they have
 * none, or while it can't be loaded. */
export function Avatar({
  id,
  name,
  size = 24,
  title,
}: {
  id?: string | null;
  name?: string | null;
  size?: number;
  title?: string;
}): ReactElement {
  const url = usePictureUrl(id);
  // the address that failed to load: a new picture is a new address, so it is tried
  const [failed, setFailed] = useState<string | null>(null);
  const picture = url && url !== failed ? url : null;
  return (
    <span
      className="avatar"
      title={title || name || ""}
      style={{ width: size, height: size, background: avatarColor(id || name), fontSize: size * AVATAR_FONT_RATIO }}
    >
      {picture ? (
        <img className="avatar-img" src={picture} alt={name || ""} onError={() => setFailed(picture)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}
