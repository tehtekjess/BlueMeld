// What floats over the board: the TTP report drawer, the peek, the tag menu, the selection pill.
import type { ReactElement } from "react";
import { PeekDrawer } from "../adjacency/PeekDrawer";
import { TagMenu } from "../tag/TagMenu";
import { TTPDrawer } from "../ttp/TTPDrawer";
import { SelectionPill } from "./SelectionPill";
import type { BoardPage } from "./useBoardPage";

export function BoardOverlays({ page }: { page: BoardPage }): ReactElement {
  const { ttpId, peekId, tagging } = page;
  const tagReq = tagging.tagReq;
  return (
    <>
      {/* keyed: another report or board starts afresh, so a save still due goes to the one it was typed in */}
      {ttpId && <TTPDrawer key={ttpId} id={ttpId} onClose={() => page.openTtp(null)} />}
      {peekId && <PeekDrawer key={peekId} otherId={peekId} stacked={!!ttpId} onClose={() => page.setPeekId(null)} />}
      {tagReq && (
        <TagMenu
          key={`${tagReq.cardId || ""}:${tagReq.start ?? ""}:${tagReq.text}`}
          req={tagReq}
          onClose={tagging.closeTag}
        />
      )}
      {page.can.edit && !tagReq && <SelectionPill within={page.streamRef} onTag={tagging.tagSelection} />}
    </>
  );
}
