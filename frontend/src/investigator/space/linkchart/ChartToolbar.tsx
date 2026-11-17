import type { ReactElement } from "react";
import { Pin, Search } from "lucide-react";
import { fmtTime, plural } from "@shared/format";
import { Button } from "@shared/ui/Button";
import { Seg } from "@shared/ui/Seg";
import { useSubmit } from "@shared/ui/useSubmit";
import { dayLabel } from "./days";
import type { Scope } from "./model";
import type { ChartDataState } from "./useChartData";
import type { ViewOptions } from "./useChartView";
import type { Find } from "./useFind";

interface ChartToolbarProps {
  options: ViewOptions;
  find: Find;
  scope: Scope;
  setScope: (s: Scope) => void;
  /** How many nodes are pinned. */
  pinned: number;
  readOnly: boolean;
  /** Releases every pin; settles once the chart has reloaded. */
  onReleasePins: () => Promise<void>;
  asOf: Pick<ChartDataState, "days" | "dayIdx" | "setDayIdx" | "atDay">;
}

/** The bar above the chart: search, suggestions, scope, what's new, releasing pins, and the "as of" slider. */
export function ChartToolbar({
  options,
  find,
  scope,
  setScope,
  pinned,
  readOnly,
  onReleasePins,
  asOf,
}: ChartToolbarProps): ReactElement {
  const { prevVisit } = options;
  return (
    <div className="lc-bar">
      <div className="search-box">
        <Search size={14} />
        <input
          className="input"
          placeholder="Find a board, IP, domain, account"
          value={options.search}
          onChange={(e) => {
            options.setSearch(e.target.value);
            find.reset();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            find.step(e.shiftKey);
          }}
          aria-label="Find on the chart"
          aria-describedby="lc-found"
        />
        <FoundCount find={find} />
      </div>
      <label className="check small">
        <input type="checkbox" checked={options.showSugg} onChange={(e) => options.setShowSugg(e.target.checked)} />{" "}
        Suggested links
      </label>
      <Seg<Scope>
        value={scope}
        onChange={setScope}
        options={[
          { value: "working", label: "Working set" },
          { value: "all", label: "Everything" },
        ]}
      />
      <label
        className="check small"
        title={prevVisit ? `Your last visit: ${fmtTime(prevVisit)}` : "This is your first visit"}
      >
        <input
          type="checkbox"
          checked={options.showNew}
          disabled={!prevVisit}
          onChange={(e) => options.setShowNew(e.target.checked)}
        />{" "}
        New since my last visit
      </label>
      {pinned > 0 && !readOnly && <ReleasePins pinned={pinned} onRelease={onReleasePins} />}
      {asOf.days.length > 1 && <AsOfSlider {...asOf} />}
    </div>
  );
}

/** How many things the search found, and which one the camera is on: "3 of 12 matches". */
function foundText(find: Find): string {
  if (!find.result) return "";
  const hits = find.result.hits.length;
  if (!hits) return "No matches";
  const count = plural(hits, "match", "matches");
  return find.at >= 0 ? `${find.at + 1} of ${count}` : count;
}

function FoundCount({ find }: { find: Find }): ReactElement {
  return (
    <span
      id="lc-found"
      className="lc-found small muted"
      aria-live="polite"
      title={find.result?.hits.length ? "Enter goes to the next match, Shift+Enter to the one before" : undefined}
    >
      {foundText(find)}
    </span>
  );
}

/** "Release N pins": busy until the chart has reloaded without them, so a second click resets nothing again. */
function ReleasePins({ pinned, onRelease }: { pinned: number; onRelease: () => Promise<void> }): ReactElement {
  const release = useSubmit(onRelease);
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={<Pin size={13} />}
      title="Let the chart lay out every node again"
      busy={release.busy}
      onClick={() => void release.submit()}
    >
      Release {plural(pinned, "pin")}
    </Button>
  );
}

/** The "as of" slider: one step per day, today at the right end. */
function AsOfSlider({ days, dayIdx, setDayIdx, atDay }: ChartToolbarProps["asOf"]): ReactElement {
  const today = days.length - 1;
  return (
    <div className="lc-asof">
      <label htmlFor="lc-day">As of</label>
      <input
        id="lc-day"
        type="range"
        min={0}
        max={today}
        step={1}
        value={dayIdx ?? today}
        onChange={(e) => setDayIdx(Number(e.target.value) === today ? null : Number(e.target.value))}
      />
      <output htmlFor="lc-day">{atDay ? dayLabel(atDay) : "Today"}</output>
    </div>
  );
}
