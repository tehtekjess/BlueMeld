// Profile pictures (SPEC 4.26): the address of a person's picture, from the versions `/me` lists.
import { useContext } from "react";
import { MeContext } from "./MeProvider";

/** A person's picture at `version`: an address the browser keeps, because a new picture is a new version. */
export function pictureUrl(userId: string, version: string): string {
  return `/v1/users/${encodeURIComponent(userId)}/picture?v=${encodeURIComponent(version)}`;
}

/** The address of a person's picture; null when they have none, or outside a signed-in page. */
export function usePictureUrl(userId: string | null | undefined): string | null {
  const pictures = useContext(MeContext)?.me.pictures;
  const version = userId ? pictures?.[userId] : undefined;
  return userId && version ? pictureUrl(userId, version) : null;
}
