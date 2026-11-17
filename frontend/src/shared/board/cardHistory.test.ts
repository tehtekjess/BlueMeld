import { describe, expect, it } from "vitest";
import { nth } from "../../test/render";
import sample from "../../test/fixtures/api/card-revisions.json";
import { fmtTime } from "../format";
import type { CardHistory, CardRevision } from "../types";
import { historyRows } from "./cardHistory";

const recorded = sample as CardHistory;
const revision = nth(recorded.revisions, 0);

/** A revision of the recorded card, `minutes` before its recorded one, with `body`. */
function earlier(body: string, minutes: number): CardRevision {
  const at = new Date(new Date(revision.edited_at).getTime() - minutes * 60_000).toISOString();
  return { ...revision, id: `crev_${minutes}`, body, edited_at: at };
}

describe("historyRows", () => {
  it("shows the recorded edit: who and when, the text before it and the text now, changed lines marked", () => {
    expect(historyRows(recorded)).toEqual([
      {
        id: revision.id,
        label: `${revision.edited_by_name} · ${fmtTime(revision.edited_at)}`,
        from: { kind: "marked", change: "del", lines: [{ text: revision.body, changed: true }] },
        to: { kind: "marked", change: "add", lines: [{ text: recorded.body, changed: true }] },
      },
    ]);
  });

  it("follows each earlier text with the next newer one, and the newest with the text now", () => {
    const history: CardHistory = {
      ...recorded,
      body: "third",
      revisions: [earlier("second", 1), earlier("first", 2)],
    };

    const steps = historyRows(history).map((r) => [r.from, r.to]);

    expect(steps).toEqual([
      [
        { kind: "marked", change: "del", lines: [{ text: "second", changed: true }] },
        { kind: "marked", change: "add", lines: [{ text: "third", changed: true }] },
      ],
      [
        { kind: "marked", change: "del", lines: [{ text: "first", changed: true }] },
        { kind: "marked", change: "add", lines: [{ text: "second", changed: true }] },
      ],
    ]);
  });

  it("names an editor whose name is missing 'Unknown'", () => {
    const [row] = historyRows({ ...recorded, revisions: [{ ...revision, edited_by_name: "" }] });

    expect(row?.label).toBe(`Unknown · ${fmtTime(revision.edited_at)}`);
  });
});
