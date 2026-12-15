import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { mockApi, reply } from "../test/render";
import { Login } from "./Login";
import authConfigSetup from "../test/fixtures/api/auth-config-setup.json";
import setupOpen from "../test/fixtures/api/setup-open.json";

const signedOut = reply(401, { detail: "Not signed in" });

describe("sign-in page: the first-run setup", () => {
  it("shows the setup instead of the form while the server has no organization", async () => {
    mockApi({ "GET /auth/config": authConfigSetup, "GET /me": signedOut, "GET /setup": setupOpen });
    render(<Login />);
    expect(await screen.findByRole("navigation", { name: "Setup steps" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Set up BlueMeld" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it("shows the sign-in form once the server has an organization", async () => {
    mockApi({ "GET /auth/config": { ...authConfigSetup, setup: false }, "GET /me": signedOut });
    render(<Login />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Set up BlueMeld" })).not.toBeInTheDocument();
  });

  it("keeps the form when the sign-in options can't be loaded", async () => {
    mockApi({ "GET /auth/config": reply(500, { detail: "Server error" }), "GET /me": signedOut });
    render(<Login />);
    expect(await screen.findByText(/Single sign-on options could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Set up BlueMeld" })).not.toBeInTheDocument();
  });
});
