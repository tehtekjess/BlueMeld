import { describe, expect, it } from "vitest";
import { ApiError } from "@shared/api";
import hub from "../../test/fixtures/api/system-hub.json";
import systems from "../../test/fixtures/api/workspace-systems.json";
import { conflictOf } from "./conflict";

// The 409 the API sends when an added identifier already names another system.
const other = systems.find((s) => s.id !== hub.id && s.identifiers.length > 0)!;
const taken = other.identifiers[0]!;
const body = {
  message: `${taken.value} already identifies ${other.label}`,
  system: { id: other.id, label: other.label },
  value: taken.value,
  observable_id: taken.observable_id,
  offer: "merge",
};

describe("identifier conflicts", () => {
  it("reads the other system from the API's 409 (sent as `system`)", () => {
    expect(conflictOf(new ApiError(409, body))).toEqual({ ...body, other: body.system });
  });

  it("keeps an `other` the body already has", () => {
    const named = { ...body, other: { id: hub.id, label: hub.label } };

    expect(conflictOf(new ApiError(409, named))?.other).toEqual({ id: hub.id, label: hub.label });
  });

  it.each([
    ["no merge offer", new ApiError(409, { ...body, offer: undefined })],
    ["another offer", new ApiError(409, { ...body, offer: "open" })],
    ["no other system", new ApiError(409, { ...body, system: undefined })],
    ["another system without an id", new ApiError(409, { ...body, system: { id: "", label: other.label } })],
    ["a sentence as the detail", new ApiError(409, body.message)],
    ["the body with another status", new ApiError(422, body)],
    ["a network failure", new TypeError("Failed to fetch")],
    ["nothing", undefined],
  ])("is not a merge offer for %s", (_case, error) => {
    expect(conflictOf(error)).toBeNull();
  });
});
