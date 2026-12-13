// What the build ships besides the app: the notices of the packages it bundles (tools/thirdPartyNotices.ts),
// which their licenses ask to go with every copy.
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "./fixtures";

const REPLAY_PLAYER = path.join(import.meta.dirname, "../../backend/bluemeld/static/replay/bluemeld-replay.js");
const HEADING = "Third-party software in this build of BlueMeld, each with its license.";

test("the server gives the notices of the packages the app bundles, each with its license", async ({ request }) => {
  const res = await request.get("/third-party-licenses.txt");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/plain");
  const text = await res.text();
  expect(text.startsWith(HEADING)).toBe(true);
  for (const name of ["react", "react-dom", "react-router", "@tanstack/react-query", "d3-zoom", "lucide-react"]) {
    expect(text).toContain(`\n${name} `);
  }
  expect(text).toContain("Permission is hereby granted");
});

test("the replay player, which every exported replay inlines, begins with the notices of its packages", () => {
  const player = fs.readFileSync(REPLAY_PLAYER, "utf8");
  expect(player.startsWith(`/*\n${HEADING}`)).toBe(true);
  expect(player).toMatch(/^d3-zoom \d\S* \(ISC\)$/m);
});
