// A system's device as a small round badge in its band's colour, as the map draws it.
import type { ReactElement } from "react";
import { cx } from "../ui/cx";
import { DeviceIcon } from "./DeviceIcon";
import { deviceOf, type DeviceSubject } from "./devices";

/** The icon's share of the badge's diameter. */
const ICON_SHARE = 0.58;

export interface DeviceBadgeProps {
  system: DeviceSubject & { band?: string };
  /** Diameter in pixels. */
  size?: number;
}

/** A system's device as a small badge in its band's colour, as on the map. */
export function DeviceBadge({ system, size = 26 }: DeviceBadgeProps): ReactElement {
  const d = deviceOf(system);
  return (
    <span
      className={cx("dev-badge", `band-${system.band || "grey"}`)}
      style={{ width: size, height: size }}
      title={d.label}
    >
      <DeviceIcon device={d} size={Math.round(size * ICON_SHARE)} title={d.label} />
    </span>
  );
}
