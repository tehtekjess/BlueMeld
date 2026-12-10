import { describe, expect, it } from "vitest";
import { footNote, modeOf, stillWaits, type FormFoot } from "./suggestForm";

describe("What a form of the plan does", () => {
  it.each([
    { editing: undefined, decides: true, mode: "add" },
    { editing: undefined, decides: false, mode: "suggest" },
    { editing: { state: "current" }, decides: true, mode: "edit" },
    { editing: { state: "current" }, decides: false, mode: "change" },
    { editing: { state: "suggested" }, decides: false, mode: "rewrite" },
  ] as const)("is to $mode", ({ editing, decides, mode }) => {
    expect(modeOf(editing, decides)).toBe(mode);
  });

  it.each([
    { form: { mode: "add" }, says: "" },
    { form: { mode: "edit" }, says: "" },
    { form: { mode: "suggest" }, says: "Mara approves it before it joins the plan." },
    { form: { mode: "change" }, says: "Mara approves it before it changes the plan." },
    { form: { mode: "change", replaces: true }, says: "It replaces your change that is waiting. Mara approves it." },
    { form: { mode: "rewrite" }, says: "It replaces your suggestion. Mara approves it." },
    {
      form: { mode: "change", replaces: true, unchanged: true },
      says: "The plan says this already. Withdraw your change to take it back.",
    },
  ] as const)("says at its foot: '$says'", ({ form, says }) => {
    expect(footNote({ replaces: false, unchanged: false, ...form } satisfies FormFoot, "Mara")).toBe(says);
  });

  it("replaces one's own change only while it waits", () => {
    const own = { id: "c1" };
    expect(stillWaits(own, { change: { id: "c1" } })).toBe(true);
    expect(stillWaits(own, { change: { id: "c2" } })).toBe(false);
    expect(stillWaits(own, { change: null })).toBe(false);
    expect(stillWaits(own, undefined)).toBe(false);
    expect(stillWaits(null, { change: { id: "c1" } })).toBe(false);
  });
});
