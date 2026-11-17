// The key to the device icons drawn on a map: a strip under a map, or a collapsible overlay on it.
import { useMemo, useState, type ReactElement } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cx } from "../ui/cx";
import { DeviceIcon } from "./DeviceIcon";
import { devicesIn, type DeviceSubject, type DeviceType } from "./devices";

/** Whether the overlay key is open, remembered per browser ("0" closed, "1" open). */
const KEY_OPEN = "bluemeld.map.devicekey";

export interface DeviceLegendProps {
  /** The systems drawn on the map; the key lists only their device types. */
  nodes: DeviceSubject[];
  className?: string;
  /** A strip under a map or in a side card, instead of the overlay. */
  strip?: boolean;
}

/** Key to the device icons drawn on a map (only the types present). `strip` sits under a map or
 * in a side card; the overlay floats on a full-screen map, collapsible, and each viewer's choice
 * is remembered in this browser. */
export function DeviceLegend({ nodes, className, strip }: DeviceLegendProps): ReactElement | null {
  const devices = useMemo(() => devicesIn(nodes), [nodes]);
  if (!strip) return <DeviceKeyOverlay devices={devices} className={className} />;
  if (!devices.length) return null;
  return (
    <div className={cx("dev-strip", className)} aria-label="Device key">
      <span className="dev-strip-title">Devices</span>
      {devices.map((d) => (
        <span key={d.key} className="dev-strip-item">
          <DeviceIcon device={d} size={14} /> {d.label}
        </span>
      ))}
    </div>
  );
}

function readOpen(): boolean {
  try {
    return localStorage.getItem(KEY_OPEN) !== "0";
  } catch {
    return true;
  }
}

function DeviceKeyOverlay({ devices, className }: { devices: DeviceType[]; className?: string }): ReactElement | null {
  const [open, setOpen] = useState(readOpen);
  if (!devices.length) return null;
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(KEY_OPEN, open ? "0" : "1");
    } catch {
      /* private window: not remembered */
    }
  };
  return (
    <div className={cx("nm-devkey", className)}>
      <button type="button" className="nm-devkey-head" onClick={toggle} aria-expanded={open}>
        <span className="grow">Devices</span>
        <span className="faint">{devices.length}</span>
        {open ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
      </button>
      {open && (
        <ul>
          {devices.map((d) => (
            <li key={d.key}>
              <DeviceIcon device={d} size={14} /> {d.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
