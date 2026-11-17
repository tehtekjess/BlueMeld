import { describe, expect, it } from "vitest";
import reviewSample from "../../test/fixtures/api/intel-ttp-report-review.json";
import type { TTPReport } from "@shared/types";
import { zoneOf } from "../review/zoneForm";
import { rebase } from "./rebase";

/** The Intel zone as loaded, with an assessment and a marking. */
const loaded = {
  ...zoneOf(reviewSample as unknown as TTPReport),
  intel_assessment: "Consistent with the cluster",
  tlp: "AMBER",
};
/** The same report after someone else changed its assessment and marking. */
const fresh = { ...loaded, intel_assessment: "Assessed by someone else", tlp: "RED" };

describe("rebase", () => {
  it("takes every fresh value when nothing was edited", () => {
    expect(rebase({ ...loaded }, loaded, fresh)).toEqual(fresh);
  });

  it("keeps the edited fields and takes fresh values in the rest (regression KD-27)", () => {
    const edited = { ...loaded, attribution_rationale: "Same lure and C2" };

    expect(rebase(edited, loaded, fresh)).toEqual({ ...fresh, attribution_rationale: "Same lure and C2" });
  });

  it("keeps the user's edit when the server changed the same field", () => {
    const edited = { ...loaded, tlp: "AMBER+STRICT" };

    expect(rebase(edited, loaded, fresh)).toEqual({ ...fresh, tlp: "AMBER+STRICT" });
  });

  it("keeps an edit that empties a field", () => {
    const edited = { ...loaded, intel_assessment: "" };

    expect(rebase(edited, loaded, fresh)).toEqual({ ...fresh, intel_assessment: "" });
  });

  it("compares lists by value, so an unchanged list takes the fresh one", () => {
    const base = { title: "Advisory", ids: ["T1566", "T1059"] };
    const next = { title: "Advisory", ids: ["T1566"] };

    expect(rebase({ title: "Edited", ids: ["T1566", "T1059"] }, base, next)).toEqual({
      title: "Edited",
      ids: ["T1566"],
    });
  });

  it("keeps an edited list", () => {
    const base = { title: "Advisory", ids: ["T1566"] };
    const next = { title: "Renamed", ids: ["T1566", "T1204"] };

    expect(rebase({ title: "Advisory", ids: [] }, base, next)).toEqual({ title: "Renamed", ids: [] });
  });
});
