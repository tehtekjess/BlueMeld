// The board's details in a window of their own, for a second screen: the side pane's tabs, paired with the board that
// opened the window (page/detailsLink.ts). Dialogs open here; a card or a TTP report opens on the board.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Undo2 } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Loading } from "@shared/ui/Loading";
import type { BoardHeader } from "@shared/types";
import { SystemPanelProvider } from "../systems/SystemPanel";
import { BoardContext, type BoardApi } from "./ctx";
import { boardActions, type BoardActions } from "./page/boardActions";
import { boardApi } from "./page/boardApi";
import { BoardModals } from "./page/BoardModals";
import { PaneContent } from "./page/BoardSidePane";
import { openDetailsLink, PAIR_PARAM, type DetailsLink, type DetailsMessage } from "./page/detailsLink";
import { reveal } from "./page/reveal";
import type { Selection } from "./page/ttpSelection";
import { useBoardPage, type BoardPage } from "./page/useBoardPage";
import { SideTabs } from "./side/SideTabs";
import "./styles/board-page.css";
import "./styles/board-side.css";
import "./styles/board-lists.css";
import "./styles/board-drawers.css";
import "./styles/board-tagmenu.css";

const NOTHING: Selection = { events: [], cards: [] };

/** The link to the board, for as long as this window is open. `onMessage` hears what the board says. */
function useBoardLink(pair: string, onMessage: (m: DetailsMessage) => void): (m: DetailsMessage) => void {
  const link = useRef<DetailsLink | null>(null);
  const heard = useRef(onMessage);
  useEffect(() => {
    heard.current = onMessage;
  });
  useEffect(() => {
    const opened = openDetailsLink(pair, (m) => heard.current(m));
    link.current = opened;
    opened.say({ t: "ready" });
    const gone = (): void => opened.say({ t: "closed" });
    window.addEventListener("pagehide", gone);
    return () => {
      window.removeEventListener("pagehide", gone);
      opened.close();
    };
  }, [pair]);
  return (m) => link.current?.say(m);
}

interface DetailsProps {
  page: BoardPage;
  actions: BoardActions;
  b: BoardHeader;
}

function Details({ page, actions, b, say }: DetailsProps & { say: (m: DetailsMessage) => void }): ReactElement {
  const title = `#${b.investigation.number} ${b.investigation.title}`;
  useEffect(() => {
    document.title = `Details · ${title}`;
  }, [title]);
  return (
    <div className="details-window">
      <header className="details-head">
        <span className="details-title" title={title}>
          {title}
        </span>
        <Button size="sm" icon={<Undo2 size={14} />} onClick={() => window.close()}>
          Put back on the board
        </Button>
      </header>
      <aside className="side-pane" aria-label="Investigation details">
        <SideTabs tab={page.tab} onTab={page.setTab} />
        <PaneContent page={page} actions={actions} />
      </aside>
      <BoardModals
        modal={page.modal}
        env={{
          invId: page.invId,
          wsId: page.wsId,
          b,
          cards: page.cardList,
          close: () => page.setModal(null),
          changed: page.changed,
          open: page.setModal,
          suggestEvents: actions.suggestEvents,
          onTtpCreated: (id) => say({ t: "openTtp", id }),
        }}
      />
    </div>
  );
}

function Paired({ wsId, invId, pair }: { wsId: string; invId: string; pair: string }): ReactElement {
  const own = useBoardPage(invId, wsId);
  const [sel, setSel] = useState(NOTHING);
  const say = useBoardLink(pair, (m) => {
    if (m.t === "close") window.close();
    else if (m.t === "tab") own.setTab(m.tab);
    else if (m.t === "selection") setSel(m.sel);
  });
  const setTab: BoardPage["setTab"] = (t) => {
    own.setTab(t);
    say({ t: "tab", tab: t });
  };
  const page: BoardPage = { ...own, setTab };
  const actions = boardActions(page);
  const b = own.board.data;
  if (!b) return <Loading />;
  const openTtp: BoardApi["openTtp"] = (id) => say({ t: "openTtp", id });
  const focusCard: BoardApi["focusCard"] = (id) => say({ t: "focusCard", id });
  const api: BoardApi = {
    ...boardApi(page, actions, b),
    openTtp,
    focusCard,
    reveal: (ref) => reveal({ focusCard, openTtp, setTab }, ref),
    selection: sel,
    toggleEvent: (id) => {
      // shown at once; the board's own answer follows
      setSel((s) => ({ ...s, events: s.events.includes(id) ? s.events.filter((x) => x !== id) : [...s.events, id] }));
      say({ t: "toggleEvent", id });
    },
  };
  return (
    <BoardContext.Provider value={api}>
      <Details page={page} actions={actions} b={b} say={say} />
    </BoardContext.Provider>
  );
}

/** The window at `/w/:wsId/i/:invId/details?board=<pair>`. */
export function DetailsWindow(): ReactElement {
  const { wsId = "", invId = "" } = useParams();
  const [params] = useSearchParams();
  return (
    <SystemPanelProvider wsId={wsId}>
      <Paired key={invId} wsId={wsId} invId={invId} pair={params.get(PAIR_PARAM) ?? ""} />
    </SystemPanelProvider>
  );
}
