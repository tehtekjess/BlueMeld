import type { ReactElement } from "react";

/** Chart geometry in SVG user units; the SVG scales to its container. */
const CHART = Object.freeze({
  width: 560,
  height: 150,
  pad: { l: 26, r: 8, t: 12, b: 26 },
  /** Most recent weeks shown. */
  maxWeeks: 16,
  /** Up to this many reports a week, every count gets a gridline; above it, 0, the middle and the top. */
  maxAllTicks: 4,
  midTick: 0.5,
  /** Gap between a gridline's label and the plot. */
  tickLabelGap: 6,
  /** Moves a gridline label's baseline down so the label sits centred on its line. */
  tickLabelDrop: 4,
  /** Space before a bar, and its width, as shares of its weekly slot. */
  barInset: 0.18,
  barWidth: 0.64,
  /** From a bar's left edge to its centre, as a share of the slot (half of `barWidth`). */
  barCentre: 0.32,
  /** Up to this many weeks, every week is labelled; above it, every other week. */
  maxAllLabels: 8,
  labelEvery: 2,
  /** Week labels' baseline above the bottom edge. */
  weekLabelBottom: 8,
});

/** Small, dependency-free bar chart for versions over time. */
export function WeekBars({ data }: { data: [string, number][] }): ReactElement {
  if (!data.length) return <div className="muted small">Nothing forwarded yet.</div>;
  const rows = data.slice(-CHART.maxWeeks);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  const { width: W, height: H, pad } = CHART;
  const bw = (W - pad.l - pad.r) / rows.length;
  const ticks =
    max <= CHART.maxAllTicks ? Array.from({ length: max + 1 }, (_, i) => i) : [0, Math.round(max * CHART.midTick), max];
  return (
    <svg className="mg-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="TTP reports forwarded per week">
      {ticks.map((t) => {
        const y = pad.t + (H - pad.t - pad.b) * (1 - t / max);
        return (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} className="mg-grid" />
            <text x={pad.l - CHART.tickLabelGap} y={y + CHART.tickLabelDrop} textAnchor="end" className="mg-axis">
              {t}
            </text>
          </g>
        );
      })}
      {rows.map(([week, n], i) => {
        const h = ((H - pad.t - pad.b) * n) / max;
        const x = pad.l + i * bw + bw * CHART.barInset;
        const y = H - pad.b - h;
        const labelled = rows.length <= CHART.maxAllLabels || i % CHART.labelEvery === rows.length % CHART.labelEvery;
        return (
          <g key={week}>
            <rect x={x} y={y} width={bw * CHART.barWidth} height={Math.max(h, 1)} rx={3} className="mg-bar">
              <title>
                {week}: {n} report{n === 1 ? "" : "s"}
              </title>
            </rect>
            {labelled && (
              <text x={x + bw * CHART.barCentre} y={H - CHART.weekLabelBottom} textAnchor="middle" className="mg-axis">
                {week.replace(/^\d{4}-/, "")}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
