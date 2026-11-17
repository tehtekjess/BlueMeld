import { describe, expect, it } from "vitest";
import type { ChartData } from "@shared/types";
import { boardNo, everything, namedGroup, obsByValue, recordedChart } from "./chartTestKit";
import { buildView, type ViewSettings } from "./model";
import { searchChart } from "./search";

/** The recorded chart with board #12, whose title has a 1 in it but not as its number. */
function withBoard12(): ChartData {
  const data = recordedChart();
  const twelve = { ...boardNo(data, 5), id: "inv_twelve", number: 12, title: "Second look at host 1" };
  return { ...data, boards: [...data.boards, twelve] };
}

function find(data: ChartData, text: string, settings: Partial<ViewSettings> = {}) {
  return searchChart(buildView(data, { ...everything, ...settings }), data, text);
}

const hitIds = (r: ReturnType<typeof searchChart>): string[] => (r?.hits ?? []).map((h) => h.id);

describe("finding on the mind map", () => {
  it("finds nothing and dims nothing for an empty search", () => {
    expect(find(recordedChart(), "   ")).toBeNull();
  });

  it("finds a board by its number alone: #1 is board 1, never #12 (regression: #19 lit #190 to #199)", () => {
    const data = withBoard12();

    expect(hitIds(find(data, "#1"))).toEqual([boardNo(data, 1).id]);
    expect(hitIds(find(data, "#12"))).toEqual(["inv_twelve"]);
    // a bare number is board 1 too, and whatever has a 1 in its text
    expect(hitIds(find(data, "1"))).toEqual(expect.arrayContaining([boardNo(data, 1).id, "inv_twelve"]));
  });

  it('searches text that starts with # as text (regression: "#apt" found nothing), and waits on a lone #', () => {
    const data = recordedChart();
    data.boards[0] = { ...data.boards[0]!, title: "Tracking #apt-lure campaign" };

    expect(hitIds(find(data, "#apt"))).toEqual([data.boards[0].id]);
    expect(find(data, "#")).toBeNull();
  });

  it("finds by title, theory, type and value, boards first by number, then observables", () => {
    const data = recordedChart();

    const r = find(data, "wks-hr-02");

    expect(r?.hits.map((h) => h.kind)).toEqual(["board", "board"]);
    expect(hitIds(r)).toEqual([boardNo(data, 2).id, boardNo(data, 5).id]);
    expect(hitIds(find(data, "203.0"))).toEqual([obsByValue(data, "203.0.113.44").id]);
  });

  it("finds what is folded into a collapsed group: the group stays bright and counts it", () => {
    const data = recordedChart();
    const g = namedGroup(data);
    const ip = obsByValue(data, "203.0.113.44");

    const r = find(data, "203.0", { collapsed: new Set([g.id]) })!;

    expect(r.hits).toEqual([{ kind: "observable", id: ip.id, inside: g.id }]);
    expect([...r.bright]).toEqual([g.id]);
    expect(r.inside.get(g.id)).toBe(1);
  });

  it("finds a group by its name first, and keeps its members bright", () => {
    const data = recordedChart();
    const g = namedGroup(data);

    const r = find(data, "invoice lure")!;

    expect(r.hits[0]).toEqual({ kind: "group", id: g.id, inside: null });
    expect([...r.bright].sort()).toEqual([...g.board_ids, ...g.observable_ids].sort());
  });

  it("leaves out what the view doesn't draw (a focus hides it)", () => {
    const data = recordedChart();

    const r = find(data, "wks-hr-02", { focus: { kind: "board", id: boardNo(data, 3).id }, showSuggestions: false });

    expect(r?.hits).toEqual([]);
  });
});
