import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { mockApi, nth, renderPage, type ApiCall } from "../../test/render";
import hubFixture from "../../test/fixtures/api/system-hub.json";
import { SystemPanelProvider } from "./SystemPanel";
import { useSystemPanel } from "./context";

type Hub = typeof hubFixture;
/** What the new-system form posts (the fields the test reads). */
interface NewSystemBody {
  label?: string;
  identifiers: { type: string; value: string }[];
}

function setup(start: Hub) {
  let hub: Hub = structuredClone(start);
  const api = mockApi({
    "GET /systems/:id": () => hub,
    "GET /systems/:id/events": { system: hub, events: [] },
    "GET /workspaces/:ws/environment/subnets": [],
    "GET /workspaces/:ws/systems": [],
    "PATCH /systems/:id": (call: ApiCall) => {
      const body = call.body as Partial<Hub>;
      return (hub = { ...hub, ...body, band_locked: body.band_locked ?? (body.band ? true : hub.band_locked) });
    },
    "POST /workspaces/:ws/systems": (call: ApiCall) => {
      const body = call.body as NewSystemBody;
      return { ...hub, id: "sys_new", label: body.label || body.identifiers[0]!.value };
    },
  });
  function Opener() {
    const panel = useSystemPanel();
    return <button onClick={() => panel.create()}>New system</button>;
  }
  const r = renderPage(
    <SystemPanelProvider wsId="ws_1">
      <Opener />
    </SystemPanelProvider>,
    { path: "/w/:wsId", url: `/w/ws_1?system=${start.id}` },
  );
  return { api, client: r.client, setHub: (h: Hub) => (hub = h) };
}

describe("system panel", () => {
  it("takes in someone else's live edit instead of showing it as unsaved (regression: Save wrote old values back)", async () => {
    const { api, client, setHub } = setup(hubFixture);
    expect(await screen.findByDisplayValue(hubFixture.label)).toBeInTheDocument();
    // someone renames the system while this panel is open
    setHub({ ...hubFixture, label: "WKS-FIN-07 (renamed)" });
    await client.invalidateQueries();
    expect(await screen.findByDisplayValue("WKS-FIN-07 (renamed)")).toBeInTheDocument();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    // a local edit, then another live change to a different field: Save sends only the local edit
    fireEvent.change(screen.getByPlaceholderText("e.g. Domain controller"), {
      target: { value: "AP lead workstation" },
    });
    setHub({ ...hubFixture, label: "WKS-FIN-07 (renamed)", owner: "Finance ops" });
    await client.invalidateQueries();
    expect(await screen.findByDisplayValue("Finance ops")).toBeInTheDocument();
    expect(screen.getByDisplayValue("AP lead workstation")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.called(`PATCH /systems/${hubFixture.id}`)).toHaveLength(1));
    expect(api.called(`PATCH /systems/${hubFixture.id}`)[0]?.body).toEqual({ role: "AP lead workstation" });
  });

  it("shows a hand-set space and makes it automatic again", async () => {
    const { api } = setup({ ...hubFixture, band: "red", band_locked: true });
    fireEvent.click(await screen.findByRole("button", { name: "Make it automatic" }));
    await waitFor(() => expect(api.called(`PATCH /systems/${hubFixture.id}`)).toHaveLength(1));
    expect(api.called(`PATCH /systems/${hubFixture.id}`)[0]?.body).toEqual({ band_locked: false });
  });

  it("keeps an identifier type picked by hand in the new-system form (regression: re-guessed on every keystroke)", async () => {
    const { api } = setup(hubFixture);
    await screen.findByDisplayValue(hubFixture.label);
    fireEvent.click(screen.getByRole("button", { name: "New system" }));
    const type = await screen.findByRole("combobox", { name: "Identifier type" });
    fireEvent.change(screen.getByRole("textbox", { name: "Identifier value" }), { target: { value: "10.9.1.10" } });
    expect(type).toHaveValue("ip"); // guessed while typing
    fireEvent.change(type, { target: { value: "host" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Identifier value" }), { target: { value: "10.9.1.11" } });
    expect(type).toHaveValue("host");
    fireEvent.click(screen.getByRole("button", { name: "Add system" }));
    await waitFor(() => expect(api.called("POST /workspaces/ws_1/systems")).toHaveLength(1));
    expect((nth(api.called("POST /workspaces/ws_1/systems"), 0).body as NewSystemBody).identifiers).toEqual([
      { type: "host", value: "10.9.1.11" },
    ]);
  });
});
