import { useState, type ReactElement } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ChevronDown, GitFork, List, Map as MapIcon, Plus } from "lucide-react";
import { useLabels } from "@shared/auth";
import { Button } from "@shared/ui/Button";
import { useHotkeys } from "@shared/ui/hotkeys";
import { Menu } from "@shared/ui/Menu";
import { Seg } from "@shared/ui/Seg";
import { useAdvancedTools } from "@shared/useAdvancedTools";
import { ListView } from "./ListView";
import { LinkChartView } from "./LinkChartView";
import { NetworkMapView } from "./NetworkMapView";
import { NewInvestigation } from "./NewInvestigation";

/** The ways to show the space, as `?view=` names them; no `?view=` (or one not listed) is the list. */
const SPACE_VIEWS = ["list", "mindmap", "map"] as const;
type SpaceViewName = (typeof SPACE_VIEWS)[number];

function isSpaceView(v: string | null): v is SpaceViewName {
  return SPACE_VIEWS.some((name) => name === v);
}

const VIEW_OPTIONS: readonly { value: SpaceViewName; label: string; icon: ReactElement }[] = [
  { value: "list", label: "List", icon: <List size={14} /> },
  { value: "mindmap", label: "Mind map", icon: <GitFork size={14} /> },
  { value: "map", label: "Network map", icon: <MapIcon size={14} /> },
];
/** The view the simpler view keeps behind "More views" (an advanced tool, SPEC Part 9). */
const ADVANCED_VIEW: SpaceViewName = "mindmap";

/** The views to pick from, and "More views" with the mind map while advanced tools are hidden (it joins
 * the views while it is the one open, so the view shown is always marked). The keys reach every view. */
function ViewPicker({ view, onChange }: { view: SpaceViewName; onChange: (v: SpaceViewName) => void }): ReactElement {
  const folded = !useAdvancedTools() && view !== ADVANCED_VIEW;
  return (
    <>
      <Seg<SpaceViewName>
        value={view}
        onChange={onChange}
        options={VIEW_OPTIONS.filter((o) => !folded || o.value !== ADVANCED_VIEW)}
      />
      {folded && (
        <Menu
          trigger={(open) => (
            <Button size="sm" variant="ghost" icon={<ChevronDown size={14} />} onClick={open}>
              More views
            </Button>
          )}
        >
          {(close) => (
            <button
              onClick={() => {
                close();
                onChange(ADVANCED_VIEW);
              }}
            >
              <GitFork size={14} /> Mind map
            </button>
          )}
        </Menu>
      )}
    </>
  );
}

/** A workspace's investigations as a list, a mind map or a network map (`?view=`), and the New button. */
export function SpaceView(): ReactElement {
  const { wsId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const asked = params.get("view");
  const view: SpaceViewName = isSpaceView(asked) ? asked : "list";
  const [creating, setCreating] = useState(false);
  // a map or mind-map replay is open: the view keys would unmount it, so they are off meanwhile
  const [replaying, setReplaying] = useState(false);
  const labels = useLabels();
  const setView = (v: SpaceViewName): void => {
    const p = new URLSearchParams(params);
    if (v === "list") p.delete("view");
    else p.set("view", v);
    setParams(p, { replace: true });
  };
  const keys = {
    n: () => setCreating(true),
    "1": () => setView("list"),
    "2": () => setView("mindmap"),
    "3": () => setView("map"),
  };
  useHotkeys(replaying ? {} : keys);

  return (
    <div className={`space space-${view}`}>
      <div className="space-bar">
        <ViewPicker view={view} onChange={setView} />
        <span className="spacer" />
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setCreating(true)} kbd="N">
          New {labels.investigation.toLowerCase() || "investigation"}
        </Button>
      </div>
      <div className="space-body">
        {view === "list" && <ListView wsId={wsId} onNew={() => setCreating(true)} />}
        {view === "mindmap" && <LinkChartView wsId={wsId} onReplayChange={setReplaying} />}
        {view === "map" && <NetworkMapView wsId={wsId} onReplayChange={setReplaying} />}
      </div>
      {creating && <NewInvestigation wsId={wsId} onClose={() => setCreating(false)} />}
    </div>
  );
}
