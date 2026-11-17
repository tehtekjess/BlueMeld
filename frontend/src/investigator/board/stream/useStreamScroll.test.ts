import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Virtualizer } from "@tanstack/react-virtual";
import type { Card } from "@shared/types";
import { card } from "../page/pageTestKit";
import { useCardCursor } from "../page/useCardCursor";
import { useScrollToSelected } from "./useStreamScroll";

const first = card({ id: "crd_first" });
const cited = card({ id: "crd_cited" });

/** The board's card cursor over a stream whose virtualizer only records where it was told to scroll. */
function streamOf(cards: readonly Card[]) {
  const scrollToIndex = vi.fn();
  const virt = { scrollToIndex } as unknown as Virtualizer<HTMLDivElement, Element>;
  const hook = renderHook(
    ({ list }: { list: readonly Card[] }) => {
      const cursor = useCardCursor({ invId: "inv_1", cards: list, draftCardId: null });
      useScrollToSelected(virt, list, cursor.selected, cursor.focused);
      return cursor;
    },
    { initialProps: { list: cards } },
  );
  return { ...hook, scrollToIndex };
}

describe("Scrolling the stream to the selected card", () => {
  it("scrolls to a focused card again when it is already selected (regression: an off-screen cited card stayed out of view)", () => {
    const { result, scrollToIndex } = streamOf([first, cited]);
    act(() => result.current.focus(cited.id));
    // the reader scrolls away; the virtualized stream drops the card's row

    act(() => result.current.focus(cited.id));

    expect(scrollToIndex.mock.calls).toEqual([
      [1, { align: "auto" }],
      [1, { align: "auto" }],
    ]);
  });

  it("doesn't scroll back to the selected card when a new card arrives", () => {
    const { result, rerender, scrollToIndex } = streamOf([first, cited]);
    act(() => result.current.select(first.id));

    rerender({ list: [first, cited, card({ id: "crd_new" })] });

    expect(scrollToIndex).toHaveBeenCalledTimes(1);
  });
});
