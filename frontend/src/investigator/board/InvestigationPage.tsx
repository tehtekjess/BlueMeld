// The investigation board: the stream of cards with its composer, the quick-action bar, the side
// pane, and the drawers and dialogs over them. The page composes; page/ holds its state, its
// actions and its parts.
import { useRef, type ReactElement } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { isNotFound } from "@shared/api";
import { useMe } from "@shared/auth";
import { showPlanSection } from "@shared/plan/planSection";
import { Empty } from "@shared/ui/Empty";
import { LoadError } from "@shared/ui/LoadError";
import { Loading } from "@shared/ui/Loading";
import { queryFailed } from "@shared/ui/QueryState";
import type { BoardHeader } from "@shared/types";
import { FILE_ACCEPT } from "./constants";
import { BoardContext } from "./ctx";
import { boardActions, type BoardActions } from "./page/boardActions";
import { boardApi } from "./page/boardApi";
import { BoardBanners } from "./page/BoardBanners";
import { BoardHead } from "./page/BoardHead";
import { boardKeyMap, type KeyWrites } from "./page/boardKeys";
import { BoardModals, type DialogEnv } from "./page/BoardModals";
import { BoardOverlays } from "./page/BoardOverlays";
import { BoardSidePane } from "./page/BoardSidePane";
import { QuickBar } from "./page/QuickBar";
import { StreamPane } from "./page/StreamPane";
import { useBoardHotkeys } from "./page/useBoardHotkeys";
import { useBoardPage, type BoardPage } from "./page/useBoardPage";
import "./styles/board-page.css";
import "./styles/board-side.css";
import "./styles/board-lists.css";
import "./styles/board-drawers.css";
import "./styles/board-tagmenu.css";

interface BoardViewProps {
  page: BoardPage;
  actions: BoardActions;
  b: BoardHeader;
}

function dialogEnv({ page, actions, b }: BoardViewProps): DialogEnv {
  return {
    invId: page.invId,
    wsId: page.wsId,
    b,
    cards: page.cardList,
    close: () => page.setModal(null),
    changed: page.changed,
    open: page.setModal,
    suggestEvents: actions.suggestEvents,
    onTtpCreated: (id) => {
      page.selection.clear();
      page.openTtp(id);
    },
  };
}

/** Only in the mock: where the quick actions stand, to compare (`?icons=` or what was chosen last). */
function mockIcons(): string {
  const asked = new URLSearchParams(window.location.search).get("icons");
  if (asked) localStorage.setItem("bluemeld.mock.icons", asked);
  return localStorage.getItem("bluemeld.mock.icons") ?? "always";
}

/** The loaded board. */
function BoardView(props: BoardViewProps): ReactElement {
  const { page, actions, b } = props;
  const me = useMe();
  const onHypothesis = (): void => {
    if (page.can.teamPost) page.setModal({ t: "hypothesis" });
    else page.setTab("summary");
  };
  return (
    <BoardContext.Provider value={boardApi(page, actions, b)}>
      <div className="board-page">
        <BoardHead
          b={b}
          invId={page.invId}
          wsId={page.wsId}
          can={page.can}
          lastHop={page.trail.back}
          onHopBack={page.trail.hopBack}
          presence={page.presence}
          onModal={page.setModal}
          onTab={page.setTab}
          onReplay={() => void actions.openReplay()}
          onDetach={page.pane.place === "window" ? undefined : page.pane.detach}
          changed={page.changed}
        />
        <BoardBanners
          b={b}
          wsId={page.wsId}
          onHypothesis={onHypothesis}
          onModal={page.setModal}
          onShowPlan={() => showPlanSection(() => page.setTab("summary"))}
          cards={page.cards.data}
        />
        <div className="board-body" data-pane={page.pane.place} data-icons={mockIcons()}>
          <StreamPane page={page} actions={actions} b={b} meId={me.user.id} />
          <QuickBar
            can={page.can}
            labels={b.labels}
            adjacentCount={b.adjacent_count}
            selectedCardId={page.cursor.selected}
            onNote={() => page.composer.current?.focus()}
            onFile={() => page.composer.current?.pickFile(FILE_ACCEPT)}
            onTag={page.tagging.tagSelection}
            onReportTtp={actions.reportAsTtp}
            onModal={page.setModal}
          />
          <BoardSidePane page={page} actions={actions} />
        </div>
        <BoardOverlays page={page} />
        <BoardModals modal={page.modal} env={dialogEnv(props)} />
      </div>
    </BoardContext.Provider>
  );
}

/** One board's page. Everything it keeps (the composer's card and reply, the drawers, the selection)
 * belongs to this board: `InvestigationPage` mounts a new one for each board. */
function OneBoard({ invId, wsId }: { invId: string; wsId: string }): ReactElement {
  const page = useBoardPage(invId, wsId);
  const actions = boardActions(page);
  const keyWrites = useRef<KeyWrites>(new Set());
  useBoardHotkeys(boardKeyMap(page, actions, keyWrites.current));
  const board = page.board;
  // a board that is gone says so; any other failed refetch keeps the board on screen
  if (isNotFound(board.error)) return <BoardNotFound />;
  if (queryFailed(board))
    return (
      <LoadError error={board.error} onRetry={() => void board.refetch()} title="Could not load this investigation" />
    );
  if (!board.data) return <Loading />;
  const home = board.data.investigation.workspace_id;
  if (home !== wsId) return <ElsewhereBoard home={home} invId={invId} />;
  return <BoardView page={page} actions={actions} b={board.data} />;
}

function BoardNotFound(): ReactElement {
  return <Empty title="Investigation not found">It may be in another workspace, or it was removed.</Empty>;
}

/** A board of another workspace than the URL's: its own workspace's URL (keeping `?ttp=` and the rest), so
 * the systems, the known values and the COP lookup are its own; not found when the user isn't on that team. */
function ElsewhereBoard({ home, invId }: { home: string; invId: string }): ReactElement {
  const { search } = useLocation();
  const me = useMe();
  if (!me.workspaces.some((w) => w.id === home)) return <BoardNotFound />;
  return <Navigate to={`/w/${home}/i/${invId}${search}`} replace />;
}

/** The board at `/w/:wsId/i/:invId`. Moving to another board (a hop, a link, Back) starts its page
 * afresh, so nothing typed or opened on one board carries over to the next. */
export function InvestigationPage(): ReactElement {
  const { wsId = "", invId = "" } = useParams();
  return <OneBoard key={invId} invId={invId} wsId={wsId} />;
}
