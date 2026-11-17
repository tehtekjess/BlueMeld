import { describe, expect, it } from "vitest";
import { fmtTime } from "@shared/format";
import { authorityBody, authorityProblem, authoritySentence, localMinute, newAuthority } from "./authority";

describe("whose authority an approval rests on", () => {
  it("says an instruction, or the customer's approval, in words; nothing for the approver's own", () => {
    expect(authoritySentence({ kind: "delegated", by: "Dana Reyes", via: "call", ref: "", at: "" })).toBe(
      "on Dana Reyes's instruction, by phone or video call",
    );
    expect(authoritySentence({ kind: "customer", by: "Sam Ortiz", via: "email", ref: "CHG-4471", at: "" })).toBe(
      "with the customer's approval: Sam Ortiz, by email (CHG-4471)",
    );
    expect(authoritySentence({ kind: "delegated", by: "Mara", via: null, ref: "", at: "" })).toBe("");
    expect(authoritySentence(null)).toBe("");
  });

  it("asks nothing more of an approver's own authority, and sends none", () => {
    const own = newAuthority(false);

    expect(authorityProblem(own, true)).toBeNull();
    expect(authorityBody(own, true)).toBeUndefined();
  });

  it("asks who gave an instruction or the customer's approval, and how", () => {
    const instruction = newAuthority(false);
    const customer = newAuthority(true);

    expect(customer.kind).toBe("customer");
    expect(authorityProblem(instruction, false)).toBe("Say whose instruction it was");
    expect(authorityProblem(customer, true)).toBe("Say who at the customer approved it");
    expect(authorityProblem({ ...customer, by: "Sam" }, true)).toBe("Say how it was given");
    const later = localMinute(new Date(Date.now() + 3_600_000));
    expect(authorityProblem({ ...customer, by: "Sam", via: "call", at: later }, true)).toBe(
      "The time can't be in the future",
    );
  });

  it("sends what was typed, the time as an instant", () => {
    const at = localMinute(new Date("2026-10-19T08:30:00Z"));

    const body = authorityBody({ kind: "delegated", by: " Dana ", via: "chat", ref: "", at }, false);

    expect(body).toEqual({ kind: "delegated", by: "Dana", via: "chat", ref: "", at: "2026-10-19T08:30:00.000Z" });
    expect(authorityBody({ kind: "delegated", by: "Dana", via: "chat", ref: "", at: "" }, false)).not.toHaveProperty(
      "at",
    ); // no time typed: the server's now
  });

  it("says when the authority was given, in the reader's time", () => {
    const at = "2026-10-19T08:30:00Z";

    expect(authoritySentence({ kind: "delegated", by: "Dana", via: "call", ref: "", at })).toContain(fmtTime(at));
  });
});
