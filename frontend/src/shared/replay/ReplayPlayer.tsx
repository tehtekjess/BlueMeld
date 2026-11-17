// The play-mode player: a keyframe document played step by step on the network map, with a
// description card and a transport bar. Its hooks are in useReplay.ts; its parts in ReplayCard.tsx
// and ReplayBar.tsx.
import { useRef, useState, type ReactElement, type RefObject } from "react";
import { Expand, X, ZoomIn, ZoomOut } from "lucide-react";
import { ZOOM } from "../map/canvasModel";
import type { NetworkCanvas } from "../map/NetworkCanvas";
import type { Keyframes } from "../types";
import { cx } from "../ui/cx";
import { useEscapeLayer } from "../ui/escapeLayer";
import { Tlp } from "../ui/Tlp";
import type { EngineState, ReplayEngine } from "./engine";
import { ReplayBar, type CardPosition } from "./ReplayBar";
import { ReplayCard } from "./ReplayCard";
import { useActivePlayer, useLatest, usePresentation, useReplayEngine, useReplayKeys } from "./useReplay";
import "../map/map.css";
import "./replay.css";

export interface ReplayPlayerProps {
  keyframes: Keyframes;
  title?: string;
  subtitle?: string;
  /** Show a close button (and close on Escape). */
  onClose?: () => void;
  /** Also show the analysts' own wording (team and Intel audiences). */
  showAnalystText?: boolean;
  /** Links on the description card; each returns null when the viewer may not open the target. */
  evidenceHref?: (id: string) => string | null;
  investigationHref?: (id: string) => string | null;
  bandTitles?: { red?: string; grey?: string; blue?: string };
  /** Start playing as soon as the map is drawn. */
  autoPlay?: boolean;
  /** Larger type, for a full-page player. */
  large?: boolean;
}

/** A replay of what happened, step by step, on the network map. */
export function ReplayPlayer({
  keyframes,
  title,
  subtitle,
  onClose,
  showAnalystText,
  evidenceHref,
  investigationHref,
  bandTitles,
  autoPlay,
  large,
}: ReplayPlayerProps): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isTopmost = useActivePlayer();
  const replay = useReplayEngine(keyframes, { bandTitles, autoPlay });
  const { engineRef, state, step } = replay;
  const [cardPos, setCardPos] = useState<CardPosition>("right");
  const { present, togglePresent } = usePresentation(rootRef, replay);

  // Escape closes the player (an Escape layer, so a dialog on top of it closes first); in full
  // screen the browser's own Escape leaves full screen instead.
  const closeRef = useLatest(onClose);
  useEscapeLayer(() => {
    if (!document.fullscreenElement) closeRef.current?.();
  }, !!onClose && !present);
  useReplayKeys({ rootRef, engineRef, isTopmost, togglePresent });

  const eng = engineRef.current;
  const total = keyframes.steps.length;
  const ticks = eng ? keyframes.steps.map((_, i) => eng.position(i + 1)) : [];

  return (
    <div ref={rootRef} className={cx("rp", present && "rp-present", large && "rp-large", `rp-card-${cardPos}`)}>
      <div className="rp-top">
        <div className="rp-titles">
          {title && <div className="rp-title">{title}</div>}
          {subtitle && <div className="rp-sub">{subtitle}</div>}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Tlp tlp={keyframes.tlp} />
          {onClose && !present && (
            <button className="rp-icon" onClick={onClose} title="Close replay (Esc)" aria-label="Close replay">
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      <div className="rp-stage">
        <div className="rp-map" ref={replay.mapRef} />
        {keyframes.draft && <div className="nm-watermark">DRAFT REPLAY</div>}
        <ZoomControls canvasRef={replay.canvasRef} eng={eng} state={state} />
        <StateLegend />
        <ReplayCard
          step={step}
          total={total}
          nodes={keyframes.nodes}
          showAnalystText={showAnalystText}
          evidenceHref={evidenceHref}
          investigationHref={investigationHref}
        />
      </div>
      <ReplayBar
        eng={eng}
        state={state}
        step={step}
        total={total}
        firstContact={keyframes.first_contact_step}
        ticks={ticks}
        cardPos={cardPos}
        onCardPos={setCardPos}
        present={present}
        onTogglePresent={togglePresent}
      />
    </div>
  );
}

function ZoomControls({
  canvasRef,
  eng,
  state,
}: {
  canvasRef: RefObject<NetworkCanvas | null>;
  eng: ReplayEngine | null;
  state: EngineState | null;
}): ReactElement {
  return (
    <div className="nm-zoom">
      <button onClick={() => canvasRef.current?.zoomBy(ZOOM.step)} title="Zoom in" aria-label="Zoom in">
        <ZoomIn size={15} />
      </button>
      <button onClick={() => canvasRef.current?.zoomBy(1 / ZOOM.step)} title="Zoom out" aria-label="Zoom out">
        <ZoomOut size={15} />
      </button>
      <button
        onClick={() => eng?.set({ fitAll: !state?.fitAll })}
        title={state?.fitAll ? "Follow the action" : "Fit everything"}
        aria-label="Toggle fit all"
        className={cx(state?.fitAll && "on")}
      >
        <Expand size={15} />
      </button>
    </div>
  );
}

function StateLegend(): ReactElement {
  return (
    <div className="nm-legend">
      <span>
        <i className="st-untouched" /> Untouched
      </span>
      <span>
        <i className="st-touched" /> Touched
      </span>
      <span>
        <i className="st-compromised" /> Compromised
      </span>
      <span>
        <i className="st-contained" /> Contained
      </span>
    </div>
  );
}
