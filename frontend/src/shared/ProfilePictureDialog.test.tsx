import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeMe, mockApi, nth, renderPage, reply } from "../test/render";
import { PICTURE_HINT, ProfilePictureDialog } from "./ProfilePictureDialog";

const ME = makeMe({ user: { id: "usr_me", name: "Alice Hunter" } });
const WITH_PICTURE = makeMe({ user: { id: "usr_me", name: "Alice Hunter" }, pictures: { usr_me: "a1b2c3" } });

function renderDialog(me = ME, routes: Record<string, unknown> = {}) {
  const refresh = vi.fn(() => Promise.resolve());
  const onClose = vi.fn();
  const api = mockApi({ "POST /me/picture": me, "DELETE /me/picture": me, ...routes });
  renderPage(<ProfilePictureDialog onClose={onClose} />, { me, refresh });
  return { api, refresh, onClose };
}

/** The dialog's file input (a file input has no role to find it by). */
function fileInput(): HTMLInputElement {
  const el = screen.getByRole("dialog").querySelector<HTMLInputElement>('input[type="file"]');
  if (!el) throw new Error("The dialog has no file input");
  return el;
}

async function findToast(text: string): Promise<HTMLElement> {
  return nth(await within(screen.getByRole("status")).findAllByText(text), -1);
}

const photo = () => new File(["png"], "me.png", { type: "image/png" });

describe("Profile picture dialog", () => {
  it("shows the person's initials, what a picture is for, and only offers to choose one", () => {
    renderDialog();
    const dialog = screen.getByRole("dialog", { name: "Profile picture" });
    expect(within(dialog).getByTitle("Alice Hunter")).toHaveTextContent("AH");
    expect(within(dialog).getByText(PICTURE_HINT)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Choose a picture…" })).toBeEnabled();
    expect(within(dialog).queryByRole("button", { name: "Remove picture" })).not.toBeInTheDocument();
    expect(fileInput()).toHaveAttribute("accept", "image/png,image/jpeg,image/webp,image/gif");
  });

  it("uploads the chosen file at once, reloads the person and says so", async () => {
    const { api, refresh } = renderDialog();
    const file = photo();
    await userEvent.upload(fileInput(), file);
    expect(await findToast("Profile picture updated")).toBeInTheDocument();
    expect((api.called("POST /me/picture")[0]?.body as FormData).get("file")).toBe(file);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says it is uploading, and offers nothing else meanwhile", async () => {
    let answer: (value: unknown) => void = () => undefined;
    renderDialog(WITH_PICTURE, { "POST /me/picture": () => new Promise((resolve) => (answer = resolve)) });
    await userEvent.upload(fileInput(), photo());
    expect(await screen.findByRole("button", { name: "Uploading…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove picture" })).toBeDisabled();
    answer(WITH_PICTURE);
    expect(await screen.findByRole("button", { name: "Choose a picture…" })).toBeEnabled();
  });

  it("shows why the server refused a file, and keeps the picture as it was", async () => {
    const { refresh } = renderDialog(ME, {
      "POST /me/picture": reply(422, { detail: "A profile picture must be a PNG, JPEG, WebP or GIF image." }),
    });
    await userEvent.upload(fileInput(), photo());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A profile picture must be a PNG, JPEG, WebP or GIF image.",
    );
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByTitle("Alice Hunter")).toHaveTextContent("AH");
  });

  it("shows the person's picture and removes it on request", async () => {
    const { api, refresh } = renderDialog(WITH_PICTURE);
    expect(screen.getByRole("img", { name: "Alice Hunter" })).toHaveAttribute(
      "src",
      "/v1/users/usr_me/picture?v=a1b2c3",
    );
    await userEvent.click(screen.getByRole("button", { name: "Remove picture" }));
    expect(await findToast("Profile picture removed")).toBeInTheDocument();
    expect(api.called("DELETE /me/picture")).toHaveLength(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("clears an earlier failure when the next try succeeds", async () => {
    let fail = true;
    renderDialog(ME, {
      "POST /me/picture": () => {
        const answer = fail ? reply(413, { detail: "A profile picture is limited to 5 MB." }) : ME;
        fail = false;
        return answer;
      },
    });
    await userEvent.upload(fileInput(), photo());
    expect(await screen.findByRole("alert")).toHaveTextContent("A profile picture is limited to 5 MB.");
    await userEvent.upload(fileInput(), photo());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("closes with its close button", async () => {
    const { onClose } = renderDialog();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
