import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, renderPage, reply } from "../test/render";
import { AttackPage } from "./AttackPage";
import { fileInput, findToast, me, org } from "./adminTestKit";

const MB = 1024 * 1024;
const imported = { techniques: 823, version: "16.1" };

/** A STIX bundle of `size` bytes (the content is not read before uploading). */
function bundle(size?: number): File {
  const f = new File(['{"type":"bundle","objects":[]}'], "enterprise-attack.json", { type: "application/json" });
  if (size !== undefined) Object.defineProperty(f, "size", { value: size });
  return f;
}

/** The ATT&CK page over the recorded organization, accepting an import. */
function renderAttack(extra: Record<string, unknown> = {}) {
  const api = mockApi({ "GET /admin/organization": org, "POST /admin/attack/import": imported, ...extra });
  renderPage(<AttackPage />, { me, path: "/attack" });
  return api;
}

describe("Admin ATT&CK catalog", () => {
  it("shows the bundled subset and says what importing adds", async () => {
    renderAttack();
    expect(await screen.findByText("Bundled subset")).toBeInTheDocument();
    expect(screen.getByText(/BlueMeld starts with a bundled Enterprise subset/)).toBeInTheDocument();
  });

  it("shows the pinned version of an imported catalog", async () => {
    renderAttack({ "GET /admin/organization": { ...org, attack_version: "15.1" } });
    expect(await screen.findByText("ATT&CK 15.1")).toBeInTheDocument();
    expect(screen.queryByText(/BlueMeld starts with a bundled Enterprise subset/)).not.toBeInTheDocument();
  });

  it("shows a placeholder for the version while the organization loads", async () => {
    renderAttack();
    expect(screen.getByText("ATT&CK …")).toBeInTheDocument();
    expect(await screen.findByText("Bundled subset")).toBeInTheDocument();
  });

  it("shows a load error, and loads again from Try again", async () => {
    let calls = 0;
    renderAttack({
      "GET /admin/organization": () => (++calls === 1 ? reply(500, { detail: "Database unavailable" }) : org),
    });
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load the pinned version");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Bundled subset")).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("opens the file picker from the upload button", async () => {
    renderAttack();
    const picked = vi.fn();
    fileInput().addEventListener("click", picked);
    await userEvent.click(screen.getByRole("button", { name: "Upload Enterprise STIX bundle" }));
    expect(picked).toHaveBeenCalledTimes(1);
  });

  it("imports a bundle, says what is now pinned, and reloads the organization", async () => {
    const api = renderAttack();
    await screen.findByText("Bundled subset");
    const file = bundle();
    await userEvent.upload(fileInput(), file);
    expect(
      await screen.findByText("Imported 823 techniques; the organization is now pinned to ATT&CK 16.1."),
    ).toBeInTheDocument();
    expect(await findToast("Imported 823 techniques")).toBeInTheDocument();
    expect((api.called("POST /admin/attack/import")[0]?.body as FormData).get("file")).toBe(file);
    await waitFor(() => expect(api.called("GET /admin/organization")).toHaveLength(2));
  });

  it("says it is importing until the server answers", async () => {
    let answer: (value: unknown) => void = () => undefined;
    renderAttack({ "POST /admin/attack/import": () => new Promise((resolve) => (answer = resolve)) });
    await screen.findByText("Bundled subset");
    await userEvent.upload(fileInput(), bundle());
    expect(await screen.findByText(/Importing; large bundles take a few seconds/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload Enterprise STIX bundle" })).toBeDisabled();
    answer(imported);
    expect(await screen.findByText(/the organization is now pinned to ATT&CK 16\.1/)).toBeInTheDocument();
    expect(screen.queryByText(/Importing; large bundles/)).not.toBeInTheDocument();
  });

  it("says how large a bundle the server takes, and how to import a larger one", async () => {
    renderAttack({ "GET /admin/organization": { ...org, attack_import_max_mb: 100 } });
    expect(await screen.findByText(/The server takes a bundle of up to 100 MB\./)).toBeInTheDocument();
    expect(screen.getByText("bluemeld import-attack enterprise-attack.json")).toBeInTheDocument();
  });

  it("uploads a bundle of exactly the server's limit (regression: MITRE's bundle was refused by the server)", async () => {
    const api = renderAttack({ "GET /admin/organization": { ...org, attack_import_max_mb: 100 } });
    await screen.findByText(/up to 100 MB/);
    await userEvent.upload(fileInput(), bundle(100 * MB));
    await waitFor(() => expect(api.called("POST /admin/attack/import")).toHaveLength(1));
  });

  it("refuses a file over the server's limit without uploading it, and names the command instead", async () => {
    const api = renderAttack({ "GET /admin/organization": { ...org, attack_import_max_mb: 100 } });
    await screen.findByText(/up to 100 MB/);
    await userEvent.upload(fileInput(), bundle(100 * MB + 1));
    expect(
      await findToast("That file is larger than the 100 MB the server takes; import it with bluemeld import-attack"),
    ).toBeInTheDocument();
    expect(api.called("POST /admin/attack/import")).toHaveLength(0);
  });

  it("follows the limit this server sets", async () => {
    const api = renderAttack({ "GET /admin/organization": { ...org, attack_import_max_mb: 150 } });
    expect(await screen.findByText(/up to 150 MB/)).toBeInTheDocument();
    await userEvent.upload(fileInput(), bundle(120 * MB));
    await waitFor(() => expect(api.called("POST /admin/attack/import")).toHaveLength(1));
  });

  it("says why an import failed, and lets the admin try another file", async () => {
    renderAttack({ "POST /admin/attack/import": reply(422, { detail: "Not an ATT&CK Enterprise bundle" }) });
    await screen.findByText("Bundled subset");
    await userEvent.upload(fileInput(), bundle());
    expect(await findToast("Not an ATT&CK Enterprise bundle")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload Enterprise STIX bundle" })).toBeEnabled();
    expect(screen.queryByText(/the organization is now pinned/)).not.toBeInTheDocument();
  });
});
