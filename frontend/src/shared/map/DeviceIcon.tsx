// A device type's icon as React SVG: the same drawing the network map uses.
import { createElement, type ReactElement } from "react";
import "./map.css";
import { ICONS } from "./deviceIcons";
import { deviceByKey, type DeviceType } from "./devices";

export interface DeviceIconProps {
  /** A device type, or its key. */
  device: DeviceType | string | undefined;
  /** Width and height in pixels. */
  size?: number;
  className?: string;
  /** An accessible name; without one the icon is decorative and hidden from assistive technology. */
  title?: string;
}

/** A device type's icon (the same drawing the map uses); the question mark for an unknown type. */
export function DeviceIcon({ device, size = 16, className, title }: DeviceIconProps): ReactElement {
  const d = typeof device === "string" ? deviceByKey(device) : device;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {(ICONS[d?.icon || "circle-help"] ?? []).map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}
