import { describe, expect, it } from "vitest";
import { ApiError } from "@shared/api";
import systems from "../../../test/fixtures/api/workspace-systems.json";
import { mergeOffer, restoreFocus } from "./tagging";

const sys = systems[0]!;

describe("mergeOffer", () => {
  const offer = {
    offer: "merge",
    message: "That value already identifies FS-01",
    system: { id: sys.id, label: sys.label },
  };

  it("reads the merge offer of a 409", () => {
    expect(mergeOffer(new ApiError(409, offer))).toEqual({ message: offer.message, system: offer.system });
  });

  it.each([
    ["another status", new ApiError(400, offer)],
    ["no offer", new ApiError(409, { ...offer, offer: undefined })],
    ["no message", new ApiError(409, { ...offer, message: 3 })],
    ["no system", new ApiError(409, { ...offer, system: null })],
    ["a system without a label", new ApiError(409, { ...offer, system: { id: sys.id } })],
    ["a plain message", new ApiError(409, "Conflict")],
    ["not an API error", new Error("offline")],
  ])("is null for %s", (_what, e) => {
    expect(mergeOffer(e)).toBeNull();
  });
});

describe("restoreFocus", () => {
  it("gives a text field the focus and its selection back", () => {
    const ta = document.body.appendChild(document.createElement("textarea"));
    ta.value = "beacon to 203.0.113.44";

    restoreFocus({ el: ta, start: 10, end: 22 });

    expect(document.activeElement).toBe(ta);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([10, 22]);
    ta.remove();
  });

  it("focuses a text field without moving its caret when no selection was kept", () => {
    const input = document.body.appendChild(document.createElement("input"));
    input.value = "abc";
    input.setSelectionRange(1, 1);

    restoreFocus({ el: input, start: null, end: null });

    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(1);
    input.remove();
  });

  it("focuses another element", () => {
    const button = document.body.appendChild(document.createElement("button"));

    restoreFocus({ el: button });

    expect(document.activeElement).toBe(button);
    button.remove();
  });

  it("does nothing for an element that left the page, or without one", () => {
    const gone = document.createElement("textarea");

    restoreFocus({ el: gone, start: 0, end: 0 });
    restoreFocus(null);

    expect(document.activeElement).toBe(document.body);
  });
});
