// The replay player's transport bar: step buttons, the clock, the scrubber with a tick per step,
// and the playback options.
import type { ReactElement, ReactNode } from "react";
import {
  ChevronsLeft,
  ChevronsRight,
  Crosshair,
  Maximize2,
  Minimize2,
  PanelBottom,
  PanelRight,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  StepForward,
  Timer,
} from "lucide-react";
import type { Step } from "../types";
import { elapsed, fmtUtc } from "../format";
import { cx } from "../ui/cx";
import type { EngineState, ReplayEngine, Speed } from "./engine";

/** The scrubber's resolution: positions run from 0 to this. */
const SLIDER_STEPS = 1000;
const PERCENT = 100;

/** Where the description card sits: beside the map or floating under it. */
export type CardPosition = "right" | "bottom";

export interface ReplayBarProps {
  /** The engine, once the map is drawn. */
  eng: ReplayEngine | null;
  state: EngineState | null;
  step: Step | null;
  total: number;
  /** The step of the first red-to-blue contact, if any. */
  firstContact: number | null;
  /** Each step's slider position (0..1). */
  ticks: number[];
  cardPos: CardPosition;
  onCardPos: (pos: CardPosition) => void;
  present: boolean;
  onTogglePresent: () => void;
}

/** The transport bar under the replay map. */
export function ReplayBar(props: ReplayBarProps): ReactElement {
  const { eng, state, step, total } = props;
  return (
    <div className="rp-bar">
      <Transport eng={eng} playing={state?.playing ?? false} />
      <div className="rp-clock">
        <div className="rp-stepno">
          Step <b>{state?.index ?? 0}</b> of {total}
        </div>
        <div className="rp-time">
          {step?.t ? fmtUtc(step.t, step.card.precision) : "—"}
          {typeof step?.elapsed_s === "number" && <span className="rp-elapsed">{elapsed(step.elapsed_s)}</span>}
        </div>
      </div>
      <Scrubber eng={eng} state={state} ticks={props.ticks} firstContact={props.firstContact} />
      <Options {...props} />
    </div>
  );
}

function Transport({ eng, playing }: { eng: ReplayEngine | null; playing: boolean }): ReactElement {
  return (
    <div className="rp-transport">
      <button className="rp-btn" onClick={() => eng?.home()} title="First (Home)" aria-label="First step">
        <SkipBack size={16} />
      </button>
      <button
        className="rp-btn"
        onClick={() => {
          eng?.pause();
          eng?.back();
        }}
        title="Step back (←)"
        aria-label="Step back"
      >
        <ChevronsLeft size={18} />
      </button>
      <button
        className="rp-btn rp-play"
        onClick={() => eng?.toggle()}
        title="Play/pause (space)"
        aria-label={playing ? "Pause" : "Play"}
      >
        {playing ? <Pause size={20} /> : <Play size={20} />}
      </button>
      <button
        className="rp-btn"
        onClick={() => {
          eng?.pause();
          eng?.forward();
        }}
        title="Step forward (→)"
        aria-label="Step forward"
      >
        <ChevronsRight size={18} />
      </button>
      <button className="rp-btn" onClick={() => eng?.end()} title="Last (End)" aria-label="Last step">
        <SkipForward size={16} />
      </button>
    </div>
  );
}

function Scrubber({
  eng,
  state,
  ticks,
  firstContact,
}: Pick<ReplayBarProps, "eng" | "state" | "ticks" | "firstContact">): ReactElement {
  const index = state?.index ?? 0;
  const value = index > 0 && eng ? Math.round(eng.position(index) * SLIDER_STEPS) : 0;
  return (
    <div className="rp-slider">
      <input
        type="range"
        min={0}
        max={SLIDER_STEPS}
        value={value}
        onChange={(e) => {
          if (!eng) return;
          eng.pause();
          eng.goTo(eng.stepAt(Number(e.target.value) / SLIDER_STEPS), false);
        }}
        aria-label="Scrub through steps"
      />
      <div className="rp-ticks" aria-hidden="true">
        {ticks.map((p, i) => (
          <span
            key={i}
            className={cx("rp-tick", i + 1 === firstContact && "first", state && i + 1 <= state.index && "done")}
            style={{ left: `${p * PERCENT}%` }}
            onClick={() => {
              eng?.pause();
              eng?.goTo(i + 1, true);
            }}
          />
        ))}
      </div>
    </div>
  );
}

function Options({
  eng,
  state,
  firstContact,
  cardPos,
  onCardPos,
  present,
  onTogglePresent,
}: ReplayBarProps): ReactElement {
  return (
    <div className="rp-opts">
      <PlaybackOptions eng={eng} state={state} />
      {firstContact && (
        <button
          className="rp-btn rp-fc"
          onClick={() => eng?.jumpToFirstContact()}
          title="Jump to first red-to-blue contact"
        >
          <Crosshair size={15} /> <span>First contact</span>
        </button>
      )}
      <button
        className="rp-btn"
        onClick={() => onCardPos(cardPos === "right" ? "bottom" : "right")}
        title="Move the description card"
      >
        {cardPos === "right" ? <PanelBottom size={15} /> : <PanelRight size={15} />}
      </button>
      <button className="rp-btn" onClick={onTogglePresent} title="Presentation mode (F)">
        {present ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
      </button>
    </div>
  );
}

/** Speed, loop, pause on each step, and the time-proportional slider. */
function PlaybackOptions({ eng, state }: Pick<ReplayBarProps, "eng" | "state">): ReactElement {
  const loop = state?.loop;
  const pauseEach = state?.pauseEach;
  const timeMode = state?.timeMode === "time";
  return (
    <>
      <select
        className="rp-select"
        value={state?.speed ?? "normal"}
        onChange={(e) => eng?.set({ speed: e.target.value as Speed })}
        aria-label="Speed"
      >
        <option value="slow">Slow</option>
        <option value="normal">Normal</option>
        <option value="fast">Fast</option>
      </select>
      <Toggle on={loop} onClick={() => eng?.set({ loop: !loop })} title="Loop">
        <Repeat size={15} />
      </Toggle>
      <Toggle
        on={pauseEach}
        onClick={() => eng?.set({ pauseEach: !pauseEach })}
        title="Pause on each step (narrated briefings)"
      >
        <StepForward size={15} />
      </Toggle>
      <Toggle
        on={timeMode}
        onClick={() => eng?.set({ timeMode: timeMode ? "event" : "time" })}
        title="Time-proportional slider"
      >
        <Timer size={15} />
      </Toggle>
    </>
  );
}

/** A button that stays pressed while its option is on. */
function Toggle({
  on,
  onClick,
  title,
  children,
}: {
  on: boolean | undefined;
  onClick: () => void;
  title: string;
  children: ReactNode;
}): ReactElement {
  return (
    <button className={cx("rp-btn", on && "on")} onClick={onClick} title={title} aria-pressed={on}>
      {children}
    </button>
  );
}
