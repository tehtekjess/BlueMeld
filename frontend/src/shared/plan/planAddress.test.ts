import { describe, expect, it } from "vitest";
import { addressOf, planAt, wholePlanAt, type PlanAt } from "./planAddress";
import { NO_FILTER } from "./planFilter";

const at = (address: string) => planAt(new URLSearchParams(address));
const written = (plan: Partial<PlanAt>, from = "") =>
  addressOf({ view: "tactic", filter: NO_FILTER, ...plan }, new URLSearchParams(from)).toString();

describe("What an address says of a plan", () => {
  it("is all of it by tactic, when it says nothing", () => {
    expect(at("")).toEqual({ view: "tactic", filter: NO_FILTER });
    expect(written({})).toBe("");
  });

  it.each([
    { address: "view=priority", plan: { view: "priority" as const, filter: NO_FILTER } },
    { address: "open=1&mine=1", plan: { filter: { ...NO_FILTER, open: true, mine: true } } },
    { address: "waiting=1", plan: { filter: { ...NO_FILTER, waiting: true } } },
    {
      address: "view=priority&tactic=impact&requirement=req_1&requirement=req_2",
      plan: { view: "priority" as const, filter: { ...NO_FILTER, tactic: "impact", requirements: ["req_1", "req_2"] } },
    },
  ])("is read as it is written: $address", ({ address, plan }) => {
    expect(written(plan)).toBe(address);
    expect(at(address)).toEqual({ view: "tactic", ...plan });
  });

  it("leaves out what it can't read", () => {
    expect(at("view=sideways&open=yes&mine=&tactic=&requirement=&waiting=0")).toEqual({
      view: "tactic",
      filter: NO_FILTER,
    });
  });

  it("keeps the rest of the address, such as the system open beside the plan", () => {
    expect(written({ view: "priority" }, "system=sys_1&open=1&tactic=impact")).toBe("system=sys_1&view=priority");
    const link = wholePlanAt(new URLSearchParams("system=sys_1&view=priority&open=1&requirement=req_1"));
    expect(link.toString()).toBe("system=sys_1&view=priority");
  });
});
