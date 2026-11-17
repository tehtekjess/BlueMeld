import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { screen } from "@testing-library/react";
import { mockApi, renderPage, reply } from "../test/render";
import { VersionsPage } from "./VersionsPage";
import { BulletinsPage } from "./BulletinsPage";
import { LiveInvestigationPage } from "./LiveInvestigationPage";
import { CopPage } from "./CopPage";
import meManagement from "../test/fixtures/api/me-management.json";
import type { Me } from "@shared/types";

const me = meManagement as unknown as Me;
const broken = reply(500, { detail: "Internal Server Error" });

// Regression (defect 53): a failed load looked like an empty list ("Nothing is awaiting a decision",
// "No advisories yet", …) or "not available".
interface Case {
  name: string;
  ui: ReactElement;
  path: string;
  url: string;
  routes: Record<string, unknown>;
  emptyText: string;
}

const cases: Case[] = [
  {
    name: "Reports",
    ui: <VersionsPage />,
    path: "/versions",
    url: "/versions",
    routes: { "GET /management/versions": broken },
    emptyText: "Nothing is awaiting a decision",
  },
  {
    name: "Bulletins",
    ui: <BulletinsPage />,
    path: "/bulletins",
    url: "/bulletins",
    routes: { "GET /management/bulletins": broken },
    emptyText: "No advisories yet",
  },
  {
    name: "Live investigation",
    ui: <LiveInvestigationPage />,
    path: "/i/:id",
    url: "/i/inv_x",
    routes: { "GET /management/investigations/:id": broken },
    emptyText: "This investigation is not available",
  },
  {
    name: "COP",
    ui: <CopPage />,
    path: "/cop",
    url: "/cop",
    routes: { "GET /cop/map": broken, "GET /cop/releases": broken },
    emptyText: "The Fusion cell has not released the picture yet.",
  },
];

describe("Management pages that fail to load", () => {
  it.each(cases)("$name shows a load error, not an empty state", async ({ ui, path, url, routes, emptyText }) => {
    mockApi({ "GET /teams": [], ...routes });
    renderPage(ui, { me, path, url });
    expect((await screen.findAllByTestId("load-error"))[0]).toHaveTextContent("Internal Server Error");
    expect(screen.queryByText(emptyText)).not.toBeInTheDocument();
  });
});
