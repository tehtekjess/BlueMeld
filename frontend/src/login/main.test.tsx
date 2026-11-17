import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { makeMe, mockApi, reply } from "../test/render";
import type * as destinationModule from "./destination";
import { go } from "./destination";
import { Login } from "./Login";

vi.mock("./destination", async (importOriginal) => ({
  ...(await importOriginal<typeof destinationModule>()),
  go: vi.fn(),
}));

const twoAreas = makeMe({ apps: ["investigator", "intel"], org_roles: ["intel"] });

beforeEach(() => {
  vi.mocked(go).mockClear();
  window.history.replaceState({}, "", "/");
});

describe("sign-in page", () => {
  it("sends a signed-in user with several areas to ?next= (regression: it showed the picker)", async () => {
    window.history.replaceState({}, "", "/?next=/intel/queue");
    mockApi({ "GET /auth/config": { oidc: false, multi_org: false }, "GET /me": twoAreas });
    render(<Login />);
    await waitFor(() => expect(go).toHaveBeenCalledWith("/intel/queue", true));
  });

  it("shows the picker when ?next= leads somewhere the user may not go", async () => {
    window.history.replaceState({}, "", "/?next=/admin/");
    mockApi({ "GET /auth/config": { oidc: false, multi_org: false }, "GET /me": twoAreas });
    render(<Login />);
    expect(await screen.findByText(`Welcome, ${twoAreas.user.name}`)).toBeInTheDocument();
    expect(go).not.toHaveBeenCalled();
  });

  it("tells a user with no areas so, and lets them sign out (regression: an empty picker)", async () => {
    const api = mockApi({
      "GET /auth/config": { oidc: false, multi_org: false },
      "GET /me": makeMe({ apps: [], workspaces: [] }),
      "POST /auth/logout": {},
    });
    render(<Login />);
    expect(await screen.findByText(/Your account has no areas to open yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(api.called("POST /auth/logout")).toHaveLength(1));
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("follows ?next= after signing in", async () => {
    window.history.replaceState({}, "", "/?next=/app/w/ws_1");
    mockApi({
      "GET /auth/config": { oidc: false, multi_org: false },
      "GET /me": reply(401, { detail: "Not signed in" }),
      "POST /auth/login": twoAreas,
    });
    render(<Login />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "lee@demo.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "bluemeld" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("/app/w/ws_1"));
  });
});
