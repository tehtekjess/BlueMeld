import { describe, expect, it } from "vitest";
import observables from "../../../test/fixtures/api/investigation-observables.json";
import { obsPayload } from "./ttpObservables";

const obs = observables.find((o) => o.type === "ip")!;

describe("obsPayload", () => {
  it("files an observable on the board by its id", () => {
    const v = { observable_id: obs.observable_id, type: obs.type, subtype: obs.subtype, value: obs.value };

    expect(obsPayload(v, "c2")).toEqual({ observable_id: obs.observable_id, field_key: "c2" });
  });

  it("files a typed value by its type and value", () => {
    const v = { type: "domain", subtype: "fqdn", value: "cdn-update-service.net" };

    expect(obsPayload(v, "")).toEqual({
      type: "domain",
      subtype: "fqdn",
      value: "cdn-update-service.net",
      field_key: "",
    });
  });
});
