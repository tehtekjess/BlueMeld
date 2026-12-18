// The board's details in a window of their own, for a second screen (SPEC Part 9, "The details in a window of their
// own"): the side pane's tabs, paired with the board that opened the window (page/detailsLink.ts). Dialogs open here;
// a card or a TTP report opens on the board.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Undo2 } from "lucide-react";
import { Button } from "@shared/ui/Button";
import { Empty } from "@shared/ui/Empty";
import { useHotkeys } from "@shared/ui/hotkeys";
import { Loading } from "@shared/ui/Loading";
import type { BoardHeader } from "@shared/types";
import { SystemPanelProvider } from "../systems/SystemPanel";
import { BoardContext, TAB_ORDER, type BoardApi, type SideTab } from "./ctx";
import { boardActions, type BoardActions } from "./page/boardActions";
import { boardApi } from "./page/boardApi";
import { BoardModals } from "./page/BoardModals";
import { PaneContent } from "./page/BoardSidePane";
import { detailsUrl, openDetailsLink, PAIR_PARAM, type DetailsLink, type DetailsMessage } from "./page/detailsLink";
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
/** How long the board has to answer before the window takes itself for left behind. */
export const ANSWER_MS = 2500;

type Pairing = "waiting" | "paired" | "orphan";

/** The link to the board, from the window's side: whether the board answered, and a way to speak to it. */
function useBoardLink(pair: string, onMessage: (m: DetailsMessage) => void): [Pairing, (m: DetailsMessage) => void] {
  const [pairing, setPairing] = useState<Pairing>("waiting");
  const link = useRef<DetailsLink | null>(null);
  const heard = useRef(onMessage);
  useEffect(() => {
    heard.current = onMessage;
  });
  useEffect(() => {
    const unanswered = window.setTimeout(() => setPairing((p) => (p === "waiting" ? "orphan" : p)), ANSWER_MS);
    const opened = openDetailsLink(pair, (m) => {
      if (m.t === "hello") {
        window.clearTimeout(unanswered);
        setPairing("paired");
      } else if (m.t === "close") window.close();
      else if (m.t === "go") window.location.replace(detailsUrl(m.path, pair));
      heard.current(m);
    });
    link.current = opened;
    opened.say({ t: "ready" });
    return () => {
      window.clearTimeout(unanswered);
      opened.close();
    };
  }, [pair]);
  return [pairing, (m) => link.current?.say(m)];
}

interface DetailsProps {
  page: BoardPage;
  actions: BoardActions;
  b: BoardHeader;
  putBack: () => void;
  onTtpCreated: (id: string) => void;
}

function Details({ page, actions, b, putBack, onTtpCreated }: DetailsProps): ReactElement {
  const title = `#${b.investigation.number} ${b.investigation.title}`;
  useEffect(() => {
    document.title = `Details · ${title}`;
  }, [title]);
  useHotkeys(Object.fromEntries(TAB_ORDER.map((t, i) => [String(i + 1), () => page.setTab(t)])));
  return (
    <div className="details-window">
      <header className="details-head">
        <span className="details-title" title={title}>
          {title}
        </span>
        <Button size="sm" icon={<Undo2 size={14} />} onClick={putBack}>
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
          onTtpCreated,
        }}
      />
    </div>
  );
}

/** What the window offers once the board that opened it has gone. */
function LeftBehind(): ReactElement {
  return (
    <div className="details-window">
      <Empty title="The board these details belong to is no longer open">
        Open the board again, and open its details from there.
        <div>
          <Button variant="primary" onClick={() => window.close()}>
            Close this window
          </Button>
        </div>
      </Empty>
    </div>
  );
}

/** The board's own page in the window, with what acts on the board sent there instead. */
function Paired({ wsId, invId, pair }: { wsId: string; invId: string; pair: string }): ReactElement {
  const own = useBoardPage(invId, wsId, { inWindow: true });
  const [sel, setSel] = useState(NOTHING);
  const [pairing, say] = useBoardLink(pair, (m) => {
    if (m.t === "hello" || m.t === "tab") own.setTab(m.tab);
    else if (m.t === "selection") setSel(m.sel);
    else if (m.t === "reveal") reveal({ focusCard, openTtp, setTab: own.setTab }, m.ref);
  });
  /** Show the board, in front of this window, where the browser allows it. */
  const onBoard = (m: DetailsMessage): void => {
    say(m);
    (window.opener as Window | null)?.focus();
  };
  const openTtp: BoardApi["openTtp"] = (id) => onBoard({ t: "openTtp", id });
  const focusCard: BoardApi["focusCard"] = (id) => onBoard({ t: "focusCard", id });
  const setTab = (t: SideTab): void => {
    own.setTab(t);
    say({ t: "tab", tab: t });
  };
  const page: BoardPage = { ...own, setTab };
  const actions = boardActions(page);
  if (pairing === "orphan") return <LeftBehind />;
  const b = own.board.data;
  if (!b || pairing === "waiting") return <Loading />;
  const api: BoardApi = {
    ...boardApi(page, actions, b),
    openTtp,
    focusCard,
    reveal: (ref) => reveal({ focusCard, openTtp, setTab }, ref),
    selection: sel,
    toggleEvent: (id) => {
      // shown at once; the board's own selection follows
      setSel((s) => ({ ...s, events: s.events.includes(id) ? s.events.filter((x) => x !== id) : [...s.events, id] }));
      say({ t: "toggleEvent", id });
    },
  };
  const putBack = (): void => {
    say({ t: "putBack" });
    window.close();
  };
  return (
    <BoardContext.Provider value={api}>
      <Details page={page} actions={actions} b={b} putBack={putBack} onTtpCreated={openTtp} />
    </BoardContext.Provider>
  );
}

/** The window at `/w/:wsId/i/:invId/details?board=<pair>`. */
export function DetailsWindow(): ReactElement {
  const { wsId = "", invId = "" } = useParams();
  const [params] = useSearchParams();
  return (
    <SystemPanelProvider key={wsId} wsId={wsId}>
      <Paired key={invId} wsId={wsId} invId={invId} pair={params.get(PAIR_PARAM) ?? ""} />
    </SystemPanelProvider>
  );
}
