import { describe, expect, it } from "vitest";
import type { ChartSelection } from "./chartTypes";
import {
  boardNo,
  everything,
  namedGroup,
  suggestionFor,
  obsByValue,
  recordedChart,
  unnamedGroup,
} from "./chartTestKit";
import { neighbours } from "./highlight";
import { buildView } from "./model";

const data = recordedChart();
const view = buildView(data, everything);
const collapsedView = buildView(data, { ...everything, collapsed: new Set([namedGroup(data).id]) });
const b3 = boardNo(data, 3);
const b4 = boardNo(data, 4);
const sprayer = obsByValue(data, "192.0.2.200");
const account = obsByValue(data, "d.ortiz");
const sugg = suggestionFor(data, b4.id);
const sorted = (s: Set<string> | null) => (s ? [...s].sort() : s);

describe("what stays bright around the selection", () => {
  it.each<[string, ChartSelection | null, string[] | null]>([
    ["nothing selected: everything", null, null],
    ["a board: itself and what it is joined to", { kind: "board", id: b3.id }, [b3.id, sprayer.id, account.id].sort()],
    [
      "an observable: itself and the boards that saw it or are suggested",
      { kind: "observable", id: sprayer.id },
      [sprayer.id, b3.id, b4.id].sort(),
    ],
    [
      "an expanded group: its members",
      { kind: "group", id: unnamedGroup(data).id },
      [b3.id, b4.id, sprayer.id, account.id].sort(),
    ],
    ["a group no longer drawn: everything", { kind: "group", id: "grp:gone" }, null],
    ["a suggestion: its two ends", { kind: "suggestion", id: sugg.id }, [b4.id, sprayer.id].sort()],
    ["a suggestion already decided: everything", { kind: "suggestion", id: "sug:gone" }, null],
  ])("for %s", (_case, sel, expected) => {
    expect(sorted(neighbours(view, sel))).toEqual(expected);
  });

  it("keeps a collapsed group bright as one node", () => {
    const g = namedGroup(data);

    expect(sorted(neighbours(collapsedView, { kind: "group", id: g.id }))).toEqual([g.id]);
  });
});
